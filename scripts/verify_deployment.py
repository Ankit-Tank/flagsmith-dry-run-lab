"""Verify a hosted Flagsmith Dry-Run Lab deployment end-to-end.

Checks UI reachability, API /health (waiting for cold starts), CORS headers
for the UI origin, sandbox /sync and /simulate responses, and scans response
bodies for key-like patterns. Prints a pass/fail report and exits non-zero on
any failure.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

KEY_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("flagsmith_server_key_prefix", re.compile(r"\bser\.[A-Za-z0-9_-]{12,}")),
    ("flagsmith_fs_prefix", re.compile(r"\bfs_[A-Za-z0-9_-]{12,}")),
    (
        "flagsmith_env_key_assignment",
        re.compile(r"FLAGSMITH_SERVER_KEY\s*[:=]\s*[\"']?[A-Za-z0-9._-]{8,}"),
    ),
    ("stripe_live_key", re.compile(r"\bsk_live_[A-Za-z0-9]{12,}")),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}")),
    ("gitlab_token", re.compile(r"\bglpat-[A-Za-z0-9_-]{16,}")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("private_key_block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
)


@dataclass(frozen=True)
class CheckResult:
    """Single check outcome in the deployment verification report."""

    name: str
    passed: bool
    detail: str


def normalize_origin(url: str) -> str:
    """Extract scheme://host[:port] origin from a full URL."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"Invalid URL (expected http:// or https://): {url!r}")
    return f"{parsed.scheme}://{parsed.netloc}"


def find_key_like_matches(text: str) -> list[str]:
    """Return names of any key-like patterns matched in text."""
    hits: list[str] = []
    for label, pattern in KEY_PATTERNS:
        if pattern.search(text):
            hits.append(label)
    return hits


def _wait_for_health(
    client: httpx.Client,
    ui_origin: str,
    timeout_seconds: int,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> tuple[httpx.Response, dict[str, object]]:
    deadline = time.monotonic() + timeout_seconds
    last_err = "no response"
    while True:
        try:
            res = client.get("/health", headers={"Origin": ui_origin}, timeout=15.0)
            if res.status_code == 200:
                payload = res.json()
                if isinstance(payload, dict) and payload.get("status") == "ok":
                    return res, payload
                last_err = f"unexpected payload: {payload!r}"
            else:
                last_err = f"HTTP {res.status_code}"
        except (httpx.HTTPError, ValueError) as exc:
            last_err = str(exc)

        if time.monotonic() >= deadline:
            break
        sleep_fn(2.0)

    raise RuntimeError(f"/health did not return status='ok' within {timeout_seconds}s ({last_err})")


def verify_deployment(
    ui_url: str,
    api_url: str,
    timeout_seconds: int = 90,
    cohort_size: int = 1000,
    ui_transport: httpx.BaseTransport | None = None,
    api_transport: httpx.BaseTransport | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> list[CheckResult]:
    """Run all deployment checks and return structured CheckResult items."""
    ui_origin = normalize_origin(ui_url)
    ui_base = ui_url.strip().rstrip("/")
    api_base = normalize_origin(api_url)
    results: list[CheckResult] = []
    captured_bodies: list[tuple[str, str]] = []

    with httpx.Client(
        base_url=ui_base,
        timeout=20.0,
        follow_redirects=True,
        transport=ui_transport,
    ) as ui_client:
        try:
            ui_res = ui_client.get("/")
            captured_bodies.append(("UI /", ui_res.text))
            if ui_res.status_code == 200 and "<html" in ui_res.text.lower():
                results.append(CheckResult("UI reachable", True, f"HTTP 200 ({ui_base})"))
            else:
                results.append(
                    CheckResult(
                        "UI reachable",
                        False,
                        f"HTTP {ui_res.status_code} (expected 200 HTML)",
                    )
                )
        except httpx.HTTPError as exc:
            results.append(CheckResult("UI reachable", False, f"request error: {exc}"))

        try:
            cfg_res = ui_client.get("/config.js")
            if cfg_res.status_code == 200:
                captured_bodies.append(("UI /config.js", cfg_res.text))
        except httpx.HTTPError:
            pass

    with httpx.Client(
        base_url=api_base,
        timeout=30.0,
        transport=api_transport,
    ) as api_client:
        health_res: httpx.Response | None = None
        try:
            health_res, health_body = _wait_for_health(
                api_client,
                ui_origin=ui_origin,
                timeout_seconds=timeout_seconds,
                sleep_fn=sleep_fn,
            )
            captured_bodies.append(("GET /health", health_res.text))
            results.append(
                CheckResult(
                    "API /health",
                    True,
                    (
                        f"status=ok, default_mode={health_body.get('default_mode')}, "
                        f"live_available={health_body.get('live_available')}, "
                        f"engine={health_body.get('engine_version')}"
                    ),
                )
            )
        except Exception as exc:
            results.append(CheckResult("API /health", False, str(exc)))

        # CORS preflight check for UI origin and untrusted origin rejection
        try:
            preflight_ok = api_client.options(
                "/sync",
                headers={
                    "Origin": ui_origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "Content-Type",
                },
            )
            preflight_bad = api_client.options(
                "/sync",
                headers={
                    "Origin": "https://untrusted.example.com",
                    "Access-Control-Request-Method": "POST",
                },
            )
            allowed_origin = preflight_ok.headers.get("access-control-allow-origin")
            bad_allowed = preflight_bad.headers.get("access-control-allow-origin")
            health_cors = (
                health_res.headers.get("access-control-allow-origin")
                if health_res is not None
                else None
            )
            if (
                allowed_origin == ui_origin
                and bad_allowed is None
                and (health_res is None or health_cors == ui_origin)
            ):
                results.append(
                    CheckResult(
                        "CORS headers",
                        True,
                        f"allows {ui_origin}; rejects untrusted origin",
                    )
                )
            else:
                results.append(
                    CheckResult(
                        "CORS headers",
                        False,
                        (
                            f"preflight={allowed_origin!r}, health={health_cors!r}, "
                            f"untrusted={bad_allowed!r} (expected {ui_origin!r} and None)"
                        ),
                    )
                )
        except httpx.HTTPError as exc:
            results.append(CheckResult("CORS headers", False, f"request error: {exc}"))

        # Sandbox POST /sync
        snapshot_id: str | None = None
        try:
            sync_res = api_client.post(
                "/sync",
                json={"mode": "sandbox"},
                headers={"Origin": ui_origin},
            )
            captured_bodies.append(("POST /sync", sync_res.text))
            if sync_res.status_code != 200:
                results.append(
                    CheckResult(
                        "Sandbox /sync",
                        False,
                        f"HTTP {sync_res.status_code}: {sync_res.text[:200]}",
                    )
                )
            else:
                sync_body = sync_res.json()
                snapshot_id = str(sync_body.get("snapshot_id") or "")
                features = sync_body.get("features") or []
                mv_flags = sync_body.get("multivariate_flags") or []
                sync_cors = sync_res.headers.get("access-control-allow-origin")
                if snapshot_id and features and mv_flags and sync_cors == ui_origin:
                    results.append(
                        CheckResult(
                            "Sandbox /sync",
                            True,
                            (
                                f"snapshot_id={snapshot_id}, features={len(features)}, "
                                f"multivariate_flags={len(mv_flags)}"
                            ),
                        )
                    )
                else:
                    results.append(
                        CheckResult(
                            "Sandbox /sync",
                            False,
                            (
                                f"incomplete payload or CORS mismatch "
                                f"(snapshot_id={snapshot_id!r}, cors={sync_cors!r})"
                            ),
                        )
                    )
        except (httpx.HTTPError, ValueError) as exc:
            results.append(CheckResult("Sandbox /sync", False, f"error: {exc}"))

        # Sandbox POST /simulate
        if snapshot_id:
            try:
                sim_res = api_client.post(
                    "/simulate",
                    json={
                        "snapshot_id": snapshot_id,
                        "cohort": {"size": cohort_size, "seed": 42, "profile": "default"},
                        "overlap_threshold": 15.0,
                    },
                    headers={"Origin": ui_origin},
                )
                captured_bodies.append(("POST /simulate", sim_res.text))
                if sim_res.status_code != 200:
                    results.append(
                        CheckResult(
                            "Sandbox /simulate",
                            False,
                            f"HTTP {sim_res.status_code}: {sim_res.text[:200]}",
                        )
                    )
                else:
                    sim_body = sim_res.json()
                    sankey = sim_body.get("sankey") or {}
                    overlap_flags = (sim_body.get("overlap") or {}).get("flags") or []
                    sim_cors = sim_res.headers.get("access-control-allow-origin")
                    if sankey and overlap_flags and sim_cors == ui_origin:
                        results.append(
                            CheckResult(
                                "Sandbox /simulate",
                                True,
                                (
                                    f"size={cohort_size}, flags={len(sankey)}, "
                                    f"timing_ms={sim_body.get('timing_ms')}"
                                ),
                            )
                        )
                    else:
                        results.append(
                            CheckResult(
                                "Sandbox /simulate",
                                False,
                                (
                                    f"empty sankey/overlap or CORS mismatch "
                                    f"(flags={len(sankey)}, cors={sim_cors!r})"
                                ),
                            )
                        )
            except (httpx.HTTPError, ValueError) as exc:
                results.append(CheckResult("Sandbox /simulate", False, f"error: {exc}"))
        else:
            results.append(
                CheckResult("Sandbox /simulate", False, "skipped because /sync did not succeed")
            )

    # Secret / key-like pattern scan across all captured responses
    secret_findings: list[str] = []
    for source_label, body_text in captured_bodies:
        matches = find_key_like_matches(body_text)
        if matches:
            secret_findings.append(f"{source_label}: {', '.join(matches)}")

    if secret_findings:
        results.append(
            CheckResult(
                "Response secret scan",
                False,
                f"key-like pattern detected ({'; '.join(secret_findings)})",
            )
        )
    else:
        results.append(
            CheckResult(
                "Response secret scan",
                True,
                f"0 key-like patterns across {len(captured_bodies)} response bodies",
            )
        )

    return results


def format_report(results: list[CheckResult]) -> str:
    """Format CheckResult items as an aligned PASS/FAIL report."""
    lines = ["Deployment Verification Report", "-" * 72]
    for item in results:
        status = "PASS" if item.passed else "FAIL"
        lines.append(f"[{status}] {item.name:<22} {item.detail}")
    lines.append("-" * 72)
    passed_count = sum(1 for item in results if item.passed)
    overall = "PASSED" if passed_count == len(results) else "FAILED"
    lines.append(f"Result: {overall} ({passed_count}/{len(results)} checks passed)")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Verify hosted UI and API deployment for Flagsmith Dry-Run Lab."
    )
    parser.add_argument(
        "--ui-url",
        default=os.environ.get("UI_URL", ""),
        required=not os.environ.get("UI_URL"),
        help="Public URL of the hosted frontend (e.g. https://flagsmith-dry-run-lab.vercel.app).",
    )
    parser.add_argument(
        "--api-url",
        default=os.environ.get("API_URL", ""),
        required=not os.environ.get("API_URL"),
        help="Public URL of the hosted backend (e.g. https://flagsmith-dry-run-lab-api.onrender.com).",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=90,
        help="Max seconds to wait for /health cold start (default: 90).",
    )
    parser.add_argument(
        "--cohort-size",
        type=int,
        default=1000,
        help="Synthetic population size for /simulate check (default: 1000).",
    )
    args = parser.parse_args()

    try:
        results = verify_deployment(
            ui_url=args.ui_url,
            api_url=args.api_url,
            timeout_seconds=args.timeout,
            cohort_size=args.cohort_size,
        )
    except Exception as exc:
        print(f"Verification FAILED: {exc}", file=sys.stderr)
        return 1

    print(format_report(results))
    return 0 if all(item.passed for item in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
