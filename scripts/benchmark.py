"""Benchmark /simulate and /diff across 1k, 5k, 10k, and 25k synthetic users.

Measures 3 warm runs (after 1 warmup run) through the FastAPI /simulate and /diff
endpoints, reports median and p95 in milliseconds, and writes docs/BENCHMARKS.md.
"""

from __future__ import annotations

import ctypes
import os
import platform
import statistics
import subprocess
import sys
import time
from datetime import date
from importlib.metadata import version
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.snapshots import SnapshotCache  # noqa: E402

COHORT_SIZES: tuple[int, ...] = (1_000, 5_000, 10_000, 25_000)
WARM_RUNS = 3

DEMO_DRAFT: dict[str, Any] = {
    "checkout_flow": {
        "variation_weights": {"variant_a": 10.0, "variant_b": 10.0},
        "segment_overrides": {"enterprise_users": False},
    }
}


def _get_cpu_description() -> str:
    if platform.system() == "Windows":
        try:
            ps_cmd = (
                "(Get-CimInstance Win32_Processor | Select-Object -First 1 -ExpandProperty Name)"
            )
            out = subprocess.check_output(
                ["powershell", "-NoProfile", "-Command", ps_cmd],
                text=True,
                timeout=5,
            ).strip()
            if out:
                return f"{out} ({os.cpu_count() or '?'} logical cores)"
        except (OSError, subprocess.SubprocessError):
            pass
    proc = platform.processor() or platform.machine() or "unknown"
    return f"{proc} ({os.cpu_count() or '?'} logical cores)"


def _get_total_ram_gb() -> str:
    if platform.system() == "Windows":

        class _MemoryStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        mem = _MemoryStatusEx()
        mem.dwLength = ctypes.sizeof(_MemoryStatusEx)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(mem)):  # type: ignore[attr-defined]
            gb = mem.ullTotalPhys / (1024**3)
            return f"{gb:.2f} GiB"
    meminfo = Path("/proc/meminfo")
    if meminfo.is_file():
        for line in meminfo.read_text(encoding="utf-8").splitlines():
            if line.startswith("MemTotal:"):
                kb = int(line.split()[1])
                return f"{kb / (1024**2):.2f} GiB"
    return "unknown"


def _percentile_95(values: list[float]) -> float:
    ordered = sorted(values)
    if not ordered:
        return 0.0
    if len(ordered) == 1:
        return ordered[0]
    pos = (len(ordered) - 1) * 0.95
    low = int(pos)
    high = min(low + 1, len(ordered) - 1)
    frac = pos - low
    return ordered[low] + (ordered[high] - ordered[low]) * frac


def _measure_endpoint_runs(
    client: TestClient,
    snapshot_id: str,
    size: int,
) -> dict[str, dict[str, Any]]:
    sim_payload = {
        "snapshot_id": snapshot_id,
        "cohort": {"size": size, "seed": 42, "profile": "default"},
        "overlap_threshold": 15.0,
    }
    diff_payload = {
        "snapshot_id": snapshot_id,
        "cohort": {"size": size, "seed": 42, "profile": "default"},
        "draft": DEMO_DRAFT,
        "overlap_threshold": 15.0,
    }

    # 1 warmup run per endpoint to populate compiled snapshot context & caches.
    warm_sim = client.post("/simulate", json=sim_payload)
    warm_sim.raise_for_status()
    warm_diff = client.post("/diff", json=diff_payload)
    warm_diff.raise_for_status()

    sim_eval_ms: list[float] = []
    sim_http_ms: list[float] = []
    diff_eval_ms: list[float] = []
    diff_http_ms: list[float] = []

    for _ in range(WARM_RUNS):
        t0 = time.perf_counter()
        res_sim = client.post("/simulate", json=sim_payload)
        http_sim = (time.perf_counter() - t0) * 1000.0
        res_sim.raise_for_status()
        sim_eval_ms.append(float(res_sim.json()["timing_ms"]))
        sim_http_ms.append(round(http_sim, 2))

        t1 = time.perf_counter()
        res_diff = client.post("/diff", json=diff_payload)
        http_diff = (time.perf_counter() - t1) * 1000.0
        res_diff.raise_for_status()
        diff_eval_ms.append(float(res_diff.json()["timing_ms"]))
        diff_http_ms.append(round(http_diff, 2))

    return {
        "simulate": {
            "eval_runs_ms": [round(v, 2) for v in sim_eval_ms],
            "eval_median_ms": round(statistics.median(sim_eval_ms), 2),
            "eval_p95_ms": round(_percentile_95(sim_eval_ms), 2),
            "http_median_ms": round(statistics.median(sim_http_ms), 2),
            "http_p95_ms": round(_percentile_95(sim_http_ms), 2),
        },
        "diff": {
            "eval_runs_ms": [round(v, 2) for v in diff_eval_ms],
            "eval_median_ms": round(statistics.median(diff_eval_ms), 2),
            "eval_p95_ms": round(_percentile_95(diff_eval_ms), 2),
            "http_median_ms": round(statistics.median(diff_http_ms), 2),
            "http_p95_ms": round(_percentile_95(diff_http_ms), 2),
        },
    }


def _render_benchmarks_md(results: dict[int, dict[str, dict[str, Any]]]) -> str:
    cpu = _get_cpu_description()
    ram = _get_total_ram_gb()
    os_info = platform.platform()
    py_ver = platform.python_version()
    today = date.today().isoformat()

    pkg_versions = {
        pkg: version(pkg)
        for pkg in (
            "fastapi",
            "flagsmith",
            "flagsmith-flag-engine",
            "httpx",
            "pydantic",
            "uvicorn",
        )
    }

    lines: list[str] = [
        "# Benchmarks — Flagsmith Dry-Run Lab",
        "",
        (
            f"Measured on **{today}** via `scripts/benchmark.py` through the FastAPI "
            "`/simulate` and `/diff` endpoints (`sandbox_environment.json`, 4 flags / 4 segments, "
            "`seed=42`, `profile=default`, 1 warmup + 3 warm runs per size)."
        ),
        "",
        "## Environment",
        "",
        "| Property | Value |",
        "|---|---|",
        f"| Date | {today} |",
        f"| OS | `{os_info}` |",
        f"| CPU | `{cpu}` |",
        f"| RAM | `{ram}` |",
        f"| Python | `{py_ver}` |",
        "| Packages | "
        + ", ".join(f"`{name}=={ver}`" for name, ver in pkg_versions.items())
        + " |",
        "",
        "## `/simulate` & `/diff` Warm Measurements (3 Warm Runs)",
        "",
        (
            "Note: `Eval Median / p95` is the backend `timing_ms` field (local flag evaluation "
            "time reported to users). `HTTP Median / p95` is the full end-to-end FastAPI request "
            "latency (cohort generation + evaluation + Sankey/Overlap/Diff analytics + linting + "
            "JSON serialization). `p95` across 3 samples uses linear interpolation "
            "(`(n - 1) * 0.95`)."
        ),
        "",
        (
            "| Users | Endpoint | Eval Runs (ms) | Eval Median (ms) | Eval p95 (ms) | "
            "HTTP Median (ms) | HTTP p95 (ms) |"
        ),
        "|---:|---|---|---:|---:|---:|---:|",
    ]

    for size in COHORT_SIZES:
        for endpoint in ("simulate", "diff"):
            m = results[size][endpoint]
            runs_str = ", ".join(f"{v:.2f}" for v in m["eval_runs_ms"])
            lines.append(
                f"| {size:,} | `POST /{endpoint}` | {runs_str} | "
                f"{m['eval_median_ms']:.2f} | {m['eval_p95_ms']:.2f} | "
                f"{m['http_median_ms']:.2f} | {m['http_p95_ms']:.2f} |"
            )

    lines.extend(
        [
            "",
            "## Optimizations Applied (Phase 8)",
            "",
            (
                "1. **One-time snapshot evaluation compilation (`_compile_snapshot_eval`):** "
                "Sanitized document preparation, `map_environment_document_to_context`, "
                "identity override segment mapping, and variation lookup tables are built once "
                "per `EnvironmentSnapshot` instead of deep-copying and re-mapping on every "
                "`/simulate` and baseline `/diff` request."
            ),
            (
                "2. **Zero per-user Pydantic `model_dump()` / mapper allocation:** "
                "`evaluate_cohort_with_segments` constructs each user's trait dictionary and "
                "`SDKEvaluationContext` directly and uses `EvalRow.model_construct(...)` for "
                "validated engine outputs."
            ),
            (
                "3. **Linear flag-partitioned diffing (`compute_diff`):** Eliminated two "
                "100k-entry `(identifier, flag)` tuple-keyed dictionaries by pairing flag-grouped "
                "rows directly."
            ),
            "",
            (
                "Equivalence verified by "
                "`backend/tests/test_engine.py::"
                "test_optimized_evaluation_matches_uncached_reference_and_repeats`."
            ),
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    cfg = Settings(
        DEFAULT_MODE="sandbox",
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
    )
    app = create_app(settings=cfg, snapshot_cache=SnapshotCache())
    client = TestClient(app)

    sync_res = client.post("/sync", json={"mode": "sandbox"})
    sync_res.raise_for_status()
    snapshot_id = str(sync_res.json()["snapshot_id"])

    results: dict[int, dict[str, dict[str, Any]]] = {}
    for size in COHORT_SIZES:
        results[size] = _measure_endpoint_runs(client, snapshot_id=snapshot_id, size=size)
        sim_m = results[size]["simulate"]
        diff_m = results[size]["diff"]
        print(
            f"[n={size:>5}] /simulate eval median={sim_m['eval_median_ms']:.2f}ms "
            f"p95={sim_m['eval_p95_ms']:.2f}ms (http median={sim_m['http_median_ms']:.2f}ms) | "
            f"/diff eval median={diff_m['eval_median_ms']:.2f}ms "
            f"p95={diff_m['eval_p95_ms']:.2f}ms (http median={diff_m['http_median_ms']:.2f}ms)"
        )

    out_path = REPO_ROOT / "docs" / "BENCHMARKS.md"
    out_path.write_text(_render_benchmarks_md(results), encoding="utf-8")
    print(f"Wrote benchmark report to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
