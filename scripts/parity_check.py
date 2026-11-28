"""200-user deterministic parity check between Dry-Run Lab simulator and Flagsmith.

Evaluates 200 synthetic users with `app.engine.evaluate_cohort` and compares
every user x flag result against:
- Flagsmith's offline Python SDK (`Flagsmith(offline_mode=True)`) on the sandbox fixture, OR
- Live Flagsmith OSS (`POST /api/v1/identities/`) when `--mode live` (or `--mode auto`
  with a reachable Flagsmith instance + server key) is used.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path

import httpx
from flagsmith import Flagsmith
from flagsmith.offline_handlers import LocalFileHandler

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.cohort import generate_cohort  # noqa: E402
from app.engine import evaluate_cohort  # noqa: E402
from app.schemas import CohortSpec  # noqa: E402
from app.snapshots import build_snapshot_from_document  # noqa: E402

SANDBOX_FIXTURE = BACKEND_DIR / "app" / "fixtures" / "sandbox_environment.json"


def _resolve_server_key(cli_key: str | None) -> str | None:
    if cli_key and cli_key.strip():
        return cli_key.strip()
    env_key = os.environ.get("FLAGSMITH_SERVER_KEY", "").strip()
    if env_key and env_key.lower() not in {"replace-me", "changeme", "your-server-key"}:
        return env_key
    key_file = os.environ.get("FLAGSMITH_SERVER_KEY_FILE", "").strip()
    if key_file and Path(key_file).is_file():
        candidate = Path(key_file).read_text(encoding="utf-8").strip()
        if candidate:
            return candidate
    return None


def _run_offline_parity(sample_size: int, seed: int) -> tuple[int, dict[str, int], list[str]]:
    raw_doc = json.loads(SANDBOX_FIXTURE.read_text(encoding="utf-8"))
    snapshot = build_snapshot_from_document(raw_doc, source="sandbox")
    users = generate_cohort(CohortSpec(size=sample_size, seed=seed, profile="default"))
    sim_rows = evaluate_cohort(snapshot, users)
    by_user_flag = {(r.identifier, r.flag): r for r in sim_rows}

    sdk = Flagsmith(
        offline_mode=True,
        offline_handler=LocalFileHandler(str(SANDBOX_FIXTURE)),
    )

    mismatches_by_flag: Counter[str] = Counter({f.name: 0 for f in snapshot.features})
    details: list[str] = []
    total_checks = 0

    for user in users:
        traits = user.traits.model_dump()
        sdk_flags = sdk.get_identity_flags(user.identifier, traits=traits)
        for feature in snapshot.features:
            total_checks += 1
            sim_row = by_user_flag[(user.identifier, feature.name)]
            sdk_flag = sdk_flags.get_flag(feature.name)
            if sim_row.enabled != sdk_flag.enabled or sim_row.value != sdk_flag.value:
                mismatches_by_flag[feature.name] += 1
                if len(details) < 10:
                    details.append(
                        f"{user.identifier}/{feature.name}: "
                        f"sim=({sim_row.enabled}, {sim_row.value!r}) "
                        f"sdk=({sdk_flag.enabled}, {sdk_flag.value!r})"
                    )

    return total_checks, dict(mismatches_by_flag), details


def _run_live_parity(
    api_url: str,
    server_key: str,
    sample_size: int,
    seed: int,
) -> tuple[int, dict[str, int], list[str]]:
    base = api_url.rstrip("/")
    with httpx.Client(base_url=base, timeout=15.0) as client:
        doc_res = client.get(
            "/api/v1/environment-document/",
            headers={"X-Environment-Key": server_key},
        )
        doc_res.raise_for_status()
        raw_doc = doc_res.json()
        env_client_key = str(raw_doc["api_key"])

        snapshot = build_snapshot_from_document(raw_doc, source="live")
        users = generate_cohort(CohortSpec(size=sample_size, seed=seed, profile="default"))
        sim_rows = evaluate_cohort(snapshot, users)
        by_user_flag = {(r.identifier, r.flag): r for r in sim_rows}

        mismatches_by_flag: Counter[str] = Counter({f.name: 0 for f in snapshot.features})
        details: list[str] = []
        total_checks = 0

        for user in users:
            traits_payload = [
                {"trait_key": key, "trait_value": val}
                for key, val in user.traits.model_dump().items()
            ]
            id_res = client.post(
                "/api/v1/identities/",
                headers={"X-Environment-Key": env_client_key},
                json={"identifier": user.identifier, "traits": traits_payload},
            )
            id_res.raise_for_status()
            id_data = id_res.json()
            live_flags = {
                str((item.get("feature") or {}).get("name") or ""): item
                for item in (id_data.get("flags") or [])
                if isinstance(item, dict)
            }

            for feature in snapshot.features:
                total_checks += 1
                sim_row = by_user_flag[(user.identifier, feature.name)]
                live_flag = live_flags.get(feature.name)
                live_enabled = bool(live_flag.get("enabled")) if live_flag else False
                live_value = live_flag.get("feature_state_value") if live_flag else None

                if sim_row.enabled != live_enabled or sim_row.value != live_value:
                    mismatches_by_flag[feature.name] += 1
                    if len(details) < 10:
                        details.append(
                            f"{user.identifier}/{feature.name}: "
                            f"sim=({sim_row.enabled}, {sim_row.value!r}) "
                            f"live=({live_enabled}, {live_value!r})"
                        )

    return total_checks, dict(mismatches_by_flag), details


def main() -> int:
    parser = argparse.ArgumentParser(description="200-user parity check against Flagsmith.")
    parser.add_argument(
        "--mode",
        choices=("auto", "offline", "live"),
        default="auto",
        help="Parity source: offline Flagsmith SDK, live Flagsmith identities API, or auto.",
    )
    parser.add_argument(
        "--api-url",
        default=os.environ.get("FLAGSMITH_API_URL", "http://localhost:8000"),
    )
    parser.add_argument("--server-key", default=None)
    parser.add_argument("--size", type=int, default=200)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    total_mismatches = 0

    if args.mode in ("offline", "auto"):
        checks, by_flag, details = _run_offline_parity(sample_size=args.size, seed=args.seed)
        mismatches = sum(by_flag.values())
        total_mismatches += mismatches
        print(
            f"[offline SDK parity] users={args.size}, comparisons={checks}, "
            f"mismatches={mismatches}, by_flag={by_flag}"
        )
        for line in details:
            print(f"  mismatch: {line}")

    if args.mode in ("live", "auto"):
        server_key = _resolve_server_key(args.server_key)
        if not server_key:
            if args.mode == "live":
                print("Live parity requested but no server key is configured.", file=sys.stderr)
                return 1
            print("[live API parity] skipped (no FLAGSMITH_SERVER_KEY configured).")
        else:
            try:
                checks, by_flag, details = _run_live_parity(
                    api_url=args.api_url,
                    server_key=server_key,
                    sample_size=args.size,
                    seed=args.seed,
                )
                mismatches = sum(by_flag.values())
                total_mismatches += mismatches
                print(
                    f"[live API parity] users={args.size}, comparisons={checks}, "
                    f"mismatches={mismatches}, by_flag={by_flag}"
                )
                for line in details:
                    print(f"  mismatch: {line}")
            except httpx.HTTPError as exc:
                if args.mode == "live":
                    print(f"Live parity failed: {exc}", file=sys.stderr)
                    return 1
                print(f"[live API parity] skipped (Flagsmith unreachable at {args.api_url}: {exc})")

    return 1 if total_mismatches > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
