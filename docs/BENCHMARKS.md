# Benchmarks — Flagsmith Dry-Run Lab

Measured on **2026-11-28** via `scripts/benchmark.py` through the FastAPI `/simulate` and `/diff` endpoints (`sandbox_environment.json`, 4 flags / 4 segments, `seed=42`, `profile=default`, 1 warmup + 3 warm runs per size).

## Environment

| Property | Value |
|---|---|
| Date | 2026-11-28 |
| OS | `Windows-11-10.0.26300-SP0` |
| CPU | `12th Gen Intel(R) Core(TM) i5-12450H (12 logical cores)` |
| RAM | `7.65 GiB` |
| Python | `3.14.4` |
| Packages | `fastapi==0.141.1`, `flagsmith==6.6.0`, `flagsmith-flag-engine==11.1.2`, `httpx==0.28.1`, `pydantic==2.13.4`, `uvicorn==0.46.0` |

## `/simulate` & `/diff` Warm Measurements (3 Warm Runs)

Note: `Eval Median / p95` is the backend `timing_ms` field (local flag evaluation time reported to users). `HTTP Median / p95` is the full end-to-end FastAPI request latency (cohort generation + evaluation + Sankey/Overlap/Diff analytics + linting + JSON serialization). `p95` across 3 samples uses linear interpolation (`(n - 1) * 0.95`).

| Users | Endpoint | Eval Runs (ms) | Eval Median (ms) | Eval p95 (ms) | HTTP Median (ms) | HTTP p95 (ms) |
|---:|---|---|---:|---:|---:|---:|
| 1,000 | `POST /simulate` | 62.26, 64.74, 58.34 | 62.26 | 64.49 | 84.35 | 85.06 |
| 1,000 | `POST /diff` | 138.75, 108.86, 118.65 | 118.65 | 136.74 | 138.16 | 158.64 |
| 5,000 | `POST /simulate` | 307.42, 335.07, 337.73 | 335.07 | 337.46 | 415.71 | 451.63 |
| 5,000 | `POST /diff` | 643.00, 690.24, 636.81 | 643.00 | 685.52 | 788.61 | 807.01 |
| 10,000 | `POST /simulate` | 609.42, 597.10, 561.27 | 597.10 | 608.19 | 737.93 | 752.72 |
| 10,000 | `POST /diff` | 1161.68, 1248.37, 1251.96 | 1248.37 | 1251.60 | 1453.22 | 1514.61 |
| 25,000 | `POST /simulate` | 1530.28, 1490.20, 1780.84 | 1530.28 | 1755.78 | 1873.33 | 2252.37 |
| 25,000 | `POST /diff` | 3137.26, 3391.59, 3390.83 | 3390.83 | 3391.51 | 3904.47 | 4122.49 |

## Optimizations Applied (Phase 8)

1. **One-time snapshot evaluation compilation (`_compile_snapshot_eval`):** Sanitized document preparation, `map_environment_document_to_context`, identity override segment mapping, and variation lookup tables are built once per `EnvironmentSnapshot` instead of deep-copying and re-mapping on every `/simulate` and baseline `/diff` request.
2. **Zero per-user Pydantic `model_dump()` / mapper allocation:** `evaluate_cohort_with_segments` constructs each user's trait dictionary and `SDKEvaluationContext` directly and uses `EvalRow.model_construct(...)` for validated engine outputs.
3. **Linear flag-partitioned diffing (`compute_diff`):** Eliminated two 100k-entry `(identifier, flag)` tuple-keyed dictionaries by pairing flag-grouped rows directly.

Equivalence verified by `backend/tests/test_engine.py::test_optimized_evaluation_matches_uncached_reference_and_repeats`.
