"""End-to-end smoke test for the Flagsmith Dry-Run Lab stack.

Waits for GET /health, runs POST /sync in sandbox and live modes, runs
POST /simulate and POST /diff with the SPEC section 11 demo draft, and
asserts non-empty results. Exits non-zero on any failure.
"""

from __future__ import annotations

import argparse
import os
import sys
import time

import httpx


def _wait_for_health(client: httpx.Client, timeout_seconds: int) -> dict[str, object]:
    deadline = time.monotonic() + timeout_seconds
    last_error = "no response"
    while time.monotonic() < deadline:
        try:
            res = client.get("/health", timeout=5.0)
            if res.status_code == 200:
                body = res.json()
                if isinstance(body, dict) and body.get("status") == "ok":
                    return body
                last_error = f"unexpected health payload: {body}"
            else:
                last_error = f"HTTP {res.status_code}"
        except httpx.HTTPError as exc:
            last_error = str(exc)
        time.sleep(2.0)
    raise RuntimeError(
        f"API /health did not become ready within {timeout_seconds}s ({last_error})."
    )


def _assert_sync(client: httpx.Client, mode: str) -> str:
    res = client.post("/sync", json={"mode": mode}, timeout=30.0)
    if res.status_code != 200:
        raise RuntimeError(f"/sync ({mode}) returned HTTP {res.status_code}: {res.text}")
    body = res.json()
    snapshot_id = body.get("snapshot_id")
    features = body.get("features") or []
    mv_flags = body.get("multivariate_flags") or []
    if not snapshot_id or not features or not mv_flags:
        raise RuntimeError(
            f"/sync ({mode}) returned incomplete payload: "
            f"snapshot_id={snapshot_id}, features={len(features)}, mv_flags={len(mv_flags)}"
        )
    print(
        f"[OK] /sync ({mode}): snapshot_id={snapshot_id}, "
        f"features={len(features)}, multivariate_flags={len(mv_flags)}"
    )
    return str(snapshot_id)


def run_smoke(api_url: str, timeout_seconds: int, sandbox_only: bool = False) -> None:
    base_url = api_url.rstrip("/")
    with httpx.Client(base_url=base_url, timeout=30.0) as client:
        health = _wait_for_health(client, timeout_seconds=timeout_seconds)
        print(
            f"[OK] /health: engine={health.get('engine_version')}, "
            f"default_mode={health.get('default_mode')}, "
            f"live_available={health.get('live_available')}"
        )

        sandbox_sid = _assert_sync(client, "sandbox")
        active_sid = sandbox_sid

        if not sandbox_only:
            if not health.get("live_available"):
                raise RuntimeError("Expected live_available=true in Compose stack, but got false.")
            active_sid = _assert_sync(client, "live")

        sim_res = client.post(
            "/simulate",
            json={
                "snapshot_id": active_sid,
                "cohort": {"size": 1000, "seed": 42, "profile": "default"},
                "overlap_threshold": 15.0,
            },
        )
        if sim_res.status_code != 200:
            raise RuntimeError(f"/simulate returned HTTP {sim_res.status_code}: {sim_res.text}")
        sim = sim_res.json()
        sankey = sim.get("sankey") or {}
        overlap_flags = (sim.get("overlap") or {}).get("flags") or []
        if not sankey or not overlap_flags:
            raise RuntimeError("POST /simulate returned empty sankey or overlap matrix.")
        print(
            f"[OK] /simulate: size={sim['cohort_summary']['size']}, "
            f"flags={len(sankey)}, timing_ms={sim['timing_ms']}"
        )

        diff_res = client.post(
            "/diff",
            json={
                "snapshot_id": active_sid,
                "cohort": {"size": 1000, "seed": 42, "profile": "default"},
                "draft": {
                    "checkout_flow": {
                        "variation_weights": {"variant_a": 10.0, "variant_b": 10.0},
                        "segment_overrides": {"enterprise_users": False},
                    }
                },
                "overlap_threshold": 15.0,
            },
        )
        if diff_res.status_code != 200:
            raise RuntimeError(f"/diff returned HTTP {diff_res.status_code}: {diff_res.text}")
        diff = diff_res.json()
        migrations = diff.get("migrations") or []
        if int(diff.get("impacted_users", 0)) <= 0 or not migrations:
            raise RuntimeError(
                "POST /diff produced empty blast radius: "
                f"impacted_users={diff.get('impacted_users')}"
            )
        print(
            f"[OK] /diff: impacted_users={diff['impacted_users']} "
            f"({diff['impacted_pct']}% {diff['severity']}), "
            f"migrations={len(migrations)}, timing_ms={diff['timing_ms']}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Smoke test Flagsmith Dry-Run Lab stack.")
    parser.add_argument(
        "--api-url",
        default=os.environ.get("API_URL", "http://localhost:8005"),
    )
    parser.add_argument("--timeout", type=int, default=120)
    parser.add_argument("--sandbox-only", action="store_true")
    args = parser.parse_args()

    try:
        run_smoke(
            api_url=args.api_url,
            timeout_seconds=args.timeout,
            sandbox_only=args.sandbox_only,
        )
        print("Smoke test PASSED.")
        return 0
    except Exception as exc:
        print(f"Smoke test FAILED: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
