# Flagsmith Dry-Run Lab

> Flagsmith previews a flag for one identity at a time. Dry-Run Lab simulates what a flag or segment change does to a whole **synthetic population** of 1k–25k users *before* you ship it, without touching production.

[![CI](https://github.com/Ankit-Tank/flagsmith-dry-run-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Ankit-Tank/flagsmith-dry-run-lab/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Track 3](https://img.shields.io/badge/Toggle%20Wars-Track%203%20(Flagsmith%20OSS)-6366F1)
![License: MIT](https://img.shields.io/badge/License-MIT-emerald)

![Flagsmith Dry-Run Lab — Population Flow Sankey](docs/screenshots/01-population-flow.png)

> More views: [Overlap Exposure & Sample User Drawer](docs/screenshots/02-overlap-heatmap-drawer.png) · [What-If Blast Radius Lab](docs/screenshots/03-whatif-diff-lab.png) · [GitHub PR Markdown Export](docs/screenshots/04-pr-export-modal.png)

- **Live Demo (Sandbox default):** `[TBD — deploy Render + Vercel per docs/DEPLOYMENT.md and insert URL here]`
- **Demo Video (2m 30s):** `[TBD — record per docs/DEMO_SCRIPT.md and insert URL here]`

---

## The problem

Flagsmith lets engineers preview how feature flags resolve for **one identity at a time**. Before shipping a multivariate split or segment override to production, teams still lack population-level visibility into three questions:

1. **Split distortion:** Is a higher-priority segment override quietly swallowing most of our experiment traffic and skewing the intended split?
2. **Experiment overlap:** Which concurrent multivariate flags hit the exact same users simultaneously, creating interaction risk?
3. **What-If blast radius:** If we adjust variation weights or disable a segment override, exactly how many users flip variants—and how can we share that evidence in a pull request?

---

## What it does

Flagsmith Dry-Run Lab reads your Flagsmith Environment Document (or a bundled offline sandbox copy) and runs all analysis locally in memory with **zero writes to Flagsmith**:

- **Population Flow (Sankey):** Visualizes `Cohort → Matched segment → Variant` for every multivariate flag, alongside a Target vs Observed split table that flags `> 2.0 pp` deviations and separates segment override shifts from sampling noise.
- **Overlap Exposure:** Builds a symmetric $N \times N$ matrix showing what percentage and count of synthetic users receive non-control variants in two flags at once. Includes an interactive `1–60%` risk threshold slider (default `15%`), **Collision risk** callouts, and a slide-over drawer showing 5 deterministic sample users and their traits.
- **What-If Blast Radius with PR Export:** Provides an in-memory Draft Editor (enable/disable flag, variation weight sliders with automatic `control = 100 - sum(variations)` remainder, segment override toggles). Computes total impacted users (`Low <10%`, `Moderate 10–30%`, `High >30%`), stacked variant migrations, per-segment shock breakdown, before/after overlap delta, and a deterministic Markdown report ready to copy or download into a GitHub PR.
- **Preflight Linter:** Surfaces 4 static configuration checks grounded in Flagsmith documentation (`MISSING_VARIATION_KEY`, `RESERVED_CONTROL_KEY`, `VARIATION_WEIGHTS_EXCEED_100`, `FEWER_THAN_TWO_OUTCOMES`) plus 2 simulation-aware checks (`OVERRIDE_DOMINATES_TRAFFIC`, `SPLIT_DEVIATION_HIGH`).
- **Optional CSV Cohort Upload:** Lets you upload a custom UTF-8 CSV cohort (up to 2 MB / 25,000 rows) via `POST /cohort/csv` instead of the deterministic synthetic population generator.

---

## How Flagsmith is used

Dry-Run Lab is built directly on Open Source Flagsmith (`Toggle Wars — Track 3`):

1. **Read-only Environment Document sync:** `simulator-api` fetches `GET /api/v1/environment-document/` using a backend-only `X-Environment-Key` server key ([`backend/app/flagsmith_client.py`](backend/app/flagsmith_client.py)). No `POST`, `PUT`, `PATCH`, or `DELETE` calls are ever sent to Flagsmith.
2. **Local evaluation with Flagsmith's own flag engine:** [`backend/app/engine.py`](backend/app/engine.py) pins `flagsmith==6.6.0` and `flagsmith-flag-engine==11.1.2`. It converts the Environment Document once per snapshot using `flagsmith.mappers.map_environment_document_to_context` (and `map_environment_document_to_identity_overrides_segments` when `identity_overrides` exist), then evaluates every user locally via `flag_engine.engine.get_evaluation_result(identity_context)`.
3. **Segments and multivariate flags:** Preserves Flagsmith's segment rules (`ALL`, `ANY`, `NONE`), `:semver` comparisons, segment override attribution (`TARGETING_MATCH; segment=<name>`), and multivariate allocation semantics (variations sum to `<= 100%`; `control` receives the remainder).
4. **Self-hosted Flagsmith OSS:** [`docker-compose.yml`](docker-compose.yml) runs `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` (`migrate`, `serve`, `run-task-processor`) backed by `postgres:15.5-alpine`, and [`scripts/seed_demo.py`](scripts/seed_demo.py) idempotently provisions 4 segments and 4 features (3 intentionally overlapping multivariate experiments + 1 disabled toggle) and writes the server-side environment key to a shared Docker volume.

### Delete Flagsmith test

If you delete Flagsmith from this repository (removing the Flagsmith Environment Document schema, `flagsmith.mappers`, and `flagsmith-flag-engine`), **nothing works**. Dry-Run Lab does not implement a custom flag evaluator or duplicate hashing logic—every Sankey link, overlap cell, What-If migration, and preflight lint rule runs directly on Flagsmith's Environment Document using Flagsmith's own evaluation engine.

---

## Quickstart

Run the full local stack (Postgres + Flagsmith OSS + demo seeder + `simulator-api` + `simulator-ui`):

```bash
git clone https://github.com/Ankit-Tank/flagsmith-dry-run-lab.git
cd flagsmith-dry-run-lab
cp .env.example .env
docker compose up --build
```

*(Tip: add `-d` to run in the background, or on Windows PowerShell run `Copy-Item .env.example .env` followed by `.\scripts\lab.ps1 up`.)*

### Service URLs

| Service | URL | Notes |
|---|---|---|
| **Dry-Run Lab UI** | http://localhost:3000 | React + Vite + custom SVG UI served by Nginx |
| **Simulator API** | http://localhost:8005/docs | FastAPI interactive OpenAPI docs & `/health` |
| **Flagsmith OSS** | http://localhost:8000 | Local Flagsmith dashboard (seeded admin from `.env`: `admin@dryrun.local` / `flagsmith-local-dev-pass`) |

### Expected output

On a clean start, Compose runs `postgres` → `migrate-db` → `flagsmith` → `seed` → `simulator-api` → `simulator-ui`:

```text
seed-1           | Seed complete: 4 segments, 4 features; server key written securely to /shared/flagsmith_server_key.
simulator-api-1  | {"level":"INFO","logger":"uvicorn.error","message":"Uvicorn running on http://0.0.0.0:8005"}
```

Verify the stack end-to-end with the smoke test (requires Python 3.12+ with `httpx`, or `.\scripts\lab.ps1 smoke`):

```bash
python scripts/smoke_test.py
```

Expected output:

```text
[OK] /health: engine=11.1.2, default_mode=live, live_available=True
[OK] /sync (sandbox): snapshot_id=..., features=4, multivariate_flags=3
[OK] /sync (live): snapshot_id=..., features=4, multivariate_flags=3
[OK] /simulate: size=1000, flags=3, timing_ms=...
[OK] /diff: impacted_users=..., migrations=..., timing_ms=...
Smoke test PASSED.
```

### 3-step "Try the demo" walkthrough

1. **Sync & inspect Population Flow:** Open `http://localhost:3000`. With the local Compose stack (`Live` mode default), click **Sync from Flagsmith**, then click **Run simulation** (defaults: `10k` synthetic population, Seed `42`, Profile `Default`). In **Population Flow** (`checkout_flow`), observe `enterprise_users` overriding `1,501` users to `variant_a` (`+11.8 pp` deviation) and the **Preflight Linter** warning above the tabs.
2. **Inspect Overlap Exposure:** Click the **Overlap Exposure** tab. The `checkout_flow × pricing_layout` cell glows at **`29.4% - 2,937 users`**. Drag the **Risk threshold** slider to `28%`, then click that cell (or **Inspect 5 users**) to open the drawer and see colliding synthetic users (such as `user_42_10`).
3. **Run What-If Blast Radius & export PR report:** Click the **What-If Lab** tab, click **Try the demo** (sets `checkout_flow` variations to `10.0% / 10.0%`, `control: 80.0%`, and disables the `enterprise_users` override), and click **Simulate Blast Radius**. Review **`4,773 users`** (`47.7%`, `High`), stacked variant migrations, and `checkout_flow × pricing_layout` dropping from `29.4%` to `9.6%` (`Risk resolved`). Click **Export PR report** to copy or download the Markdown report.

---

## Windows notes

- **Docker Desktop memory:** `docker-compose.yml` sets `mem_limit` caps totaling ~3.5 GiB across all containers (`postgres` 512m, `migrate-db` 512m, `flagsmith` 1024m, `flagsmith-task-processor` 512m, `seed` 256m, `simulator-api` 512m, `simulator-ui` 256m). Allocate at least **4 GB** RAM to Docker Desktop (Settings → Resources, or `.wslconfig` for WSL 2).
- **Port conflicts (`8000`, `8005`, `3000`):** If any port is already bound on your host, update `FLAGSMITH_HOST_PORT`, `API_HOST_PORT`, or `UI_HOST_PORT` in `.env`. If you change `API_HOST_PORT` or `UI_HOST_PORT`, also update `VITE_API_BASE_URL` and `ALLOWED_ORIGINS` in `.env` so browser requests and CORS match.
- **LF line endings:** [`.gitattributes`](.gitattributes) enforces LF line endings on `*.sh`, `*.py`, `Dockerfile*`, `*.yml`, `Makefile`, `*.conf`, and `*.template` so Linux Docker builds succeed cleanly from Windows checkouts. Use [`scripts/lab.ps1`](scripts/lab.ps1) (`up`, `down`, `reset`, `logs`, `smoke`, `config`, `build`) if `make` is not installed.

---

## Hosted demo and Sandbox mode

Hosted deployments use **`DEFAULT_MODE=sandbox`** ([`render.yaml`](render.yaml)) so every view works out of the box from the bundled [`backend/app/fixtures/sandbox_environment.json`](backend/app/fixtures/sandbox_environment.json) snapshot (4 features, 4 segments, zero secrets).

- **Honest hosting note:** Dry-Run Lab **runs on free tiers; sandbox needs no Flagsmith**.
- **Auto-start in Sandbox mode:** On initial load in Sandbox mode, the UI automatically calls `/health`, `/sync` (`sandbox`), and `/simulate` (`10,000` synthetic users, seed `42`) so charts appear immediately.
- **Cold-start handling:** Free-tier Render containers sleep after 15 minutes of inactivity and take ~30–60s to wake. If `/health` takes longer than 3 seconds, the UI displays an amber `WakeBanner` and polls `/health` automatically up to ~90s.
- **Live off indicator:** When no `FLAGSMITH_SERVER_KEY` is configured on the backend (`live_available: false`), the **Live** toggle is disabled with a visible `Live off (no server key)` badge.

---

## Use it with your own Flagsmith

You can point the **local** backend at any Flagsmith Cloud or self-hosted Flagsmith instance via `.env` (never through the browser):

1. In your Flagsmith dashboard, open **Environment → API Keys** and copy a **Server-side Environment Key** (`ser....`, not a client key).
2. In your local `.env`:
   - Set `FLAGSMITH_API_URL=https://api.flagsmith.com` (or your self-hosted HTTPS Flagsmith URL)
   - Set `FLAGSMITH_SERVER_KEY=ser.<your-server-key>`
   - Set `DEFAULT_MODE=live` (standalone backend) or `COMPOSE_DEFAULT_MODE=live`
3. Start the backend locally (`cd backend && .\.venv\Scripts\uvicorn.exe app.main:app --port 8005` + `cd frontend && npm run dev`). *(Note: [`docker-compose.yml`](docker-compose.yml) sets `FLAGSMITH_API_URL: http://flagsmith:8000` and `FLAGSMITH_SERVER_KEY_FILE: /shared/flagsmith_server_key` for its bundled Flagsmith container; override those two lines in a local `docker-compose.override.yml` if pointing Compose at an external Flagsmith.)*

Why not allow arbitrary URLs in the hosted UI? Accepting a client-supplied Flagsmith URL on a public backend introduces SSRF risk and asks users to paste server keys into a third-party app.

---

## Architecture diagram

```text
┌──────────────────────────── docker compose (local) ────────────────────────────┐
│                                                                                │
│  flagsmith (8000) + postgres        simulator-api (8005)         simulator-ui  │
│  self-hosted Flagsmith OSS   ◄──── GET /api/v1/environment-     (3000)         │
│  seeded with 3 overlapping         document/  (server key)      React + Vite   │
│  multivariate experiments          │                              + SVG visuals │
│                                    ▼                                  │         │
│                         ┌─────────────────────┐   REST/JSON           │         │
│                         │ FastAPI             │◄──────────────────────┘         │
│                         │ sync · cohort ·     │                                 │
│                         │ evaluator · mutator │                                 │
│                         │ linter · analytics  │                                 │
│                         └─────────────────────┘                                 │
└────────────────────────────────────────────────────────────────────────────────┘

Hosted: Vercel/Netlify (UI)  →  Render (simulator-api, Docker)  →  [optional] Railway/Render Flagsmith
        Default mode on hosted link = SANDBOX (bundled environment document, no Flagsmith needed)
```

For the full component map, middleware order, caching model, and SPEC reconciliation, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## API table

All endpoints return JSON. Errors follow `{ "error": { "code": str, "message": str, "hint": str | null, "details"?: object } }` without keys, raw documents, or stack traces. Expired snapshots return HTTP `409` (`snapshot_expired`) with `details.fresh_snapshot_id`.

| Method | Path | Body (summary) | Returns (summary) |
|---|---|---|---|
| `GET` | `/health` | none | `status`, `version`, `engine_version`, `default_mode`, `live_available` |
| `POST` | `/sync` | `{ mode?: "live" \| "sandbox" }` | `snapshot_id`, `source`, `fetched_at`, `environment_name`, `features[]`, `segments[]`, `multivariate_flags[]`, `lint[]` |
| `POST` | `/cohort/csv` | Raw UTF-8 `text/csv` (max 2 MB, max 25,000 rows, requires `identifier` column) | `cohort_id`, `size`, `columns[]`, `inferred_types{}`, `preview_rows[5]` |
| `POST` | `/simulate` | `{ snapshot_id, cohort?: CohortSpec, overlap_threshold?: 15.0 }` | `snapshot_id`, `timing_ms`, `cohort_summary`, `sankey{flag}`, `overlap`, `lint[]` |
| `POST` | `/diff` | `{ snapshot_id, cohort?: CohortSpec, draft?: { flag: DraftChange }, overlap_threshold?: 15.0 }` | `impacted_users`, `impacted_pct`, `severity`, `migrations[]`, `segment_breakdown[]`, `overlap_before`, `overlap_after`, `timing_ms` |
| `POST` | `/export-md` | Same as `/diff` | `{ markdown: str }` (deterministic, recomputed server-side) |

---

## Configuration

Every environment variable defined across [`backend/app/config.py`](backend/app/config.py), [`.env.example`](.env.example), [`docker-compose.yml`](docker-compose.yml), and the frontend build/container config:

| Variable | Default | Scope | Purpose |
|---|---|---|---|
| `APP_VERSION` | `0.1.0` | Backend | Reported in `GET /health` |
| `DEFAULT_MODE` | `sandbox` | Backend | Default sync mode (`sandbox` or `live`) |
| `COMPOSE_DEFAULT_MODE` | `live` | Docker Compose | Overrides `DEFAULT_MODE` inside `docker-compose.yml` |
| `FLAGSMITH_API_URL` | `http://localhost:8000` | Backend | Server-side Flagsmith base URL (Compose sets `http://flagsmith:8000`) |
| `FLAGSMITH_SERVER_KEY` | `None` (`replace-me` in `.env.example`) | Backend | Server-side `X-Environment-Key` (never exposed to frontend) |
| `FLAGSMITH_SERVER_KEY_FILE` | `None` (Compose: `/shared/flagsmith_server_key`) | Backend | File fallback when `FLAGSMITH_SERVER_KEY` is unset or a placeholder |
| `FLAGSMITH_ALLOWED_INSECURE_HOSTS` | `[]` (Compose: `flagsmith`) | Backend | Explicit internal hosts allowed over `http://` alongside `localhost`/`127.0.0.1`/`::1` |
| `ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Backend | Explicit comma-separated CORS origins (wildcard `*` rejected) |
| `MAX_COHORT_SIZE` | `25000` | Backend | Maximum synthetic/CSV users per simulation (`100–25000`) |
| `MAX_CONCURRENT_SIMULATIONS` | `2` | Backend | Max simultaneous CPU-heavy simulations (bounds memory; `1` on 512 MB hosts) |
| `TRUSTED_PROXY_HOPS` | `0` | Backend | Trusted reverse-proxy hops; `0` ignores `X-Forwarded-For` (rate limit keyed on socket peer), `1` behind Render/Fly |
| `SNAPSHOT_TTL_SECONDS` | `900` | Backend | In-memory LRU cache TTL for snapshots and uploaded CSV cohorts |
| `RATE_LIMIT_PER_MINUTE` | `60` | Backend | Per-IP sliding-window request limit |
| `MAX_REQUEST_BODY_BYTES` | `1048576` | Backend | Max JSON request body size (1 MB; `/cohort/csv` allows 2 MB) |
| `LIVE_SYNC_MIN_INTERVAL_SECONDS` | `5` | Backend | Cooldown throttling live Flagsmith document fetches |
| `PORT` | `8005` | Backend Docker | Runtime HTTP bind port (`${PORT:-8005}` for Render compatibility) |
| `VITE_API_BASE_URL` | `http://localhost:8005` | Frontend / Compose | Build-time API base URL for Vite and Compose `API_BASE_URL` |
| `API_BASE_URL` | `http://localhost:8005` | Frontend Nginx | Runtime API base URL injected into `/config.js` at container start |
| `FLAGSMITH_HOST_PORT` | `8000` | Docker Compose | Host port mapped to Flagsmith OSS `:8000` |
| `API_HOST_PORT` | `8005` | Docker Compose | Host port mapped to `simulator-api` `:8005` |
| `UI_HOST_PORT` | `3000` | Docker Compose | Host port mapped to `simulator-ui` `:3000` |
| `POSTGRES_PASSWORD` | `flagsmith-local-dev` | Docker Compose | Local Postgres password (playground only) |
| `DJANGO_SECRET_KEY` | `local-dev-only-change-before-public-exposure` | Docker Compose | Local Flagsmith Django secret (playground only) |
| `WAREHOUSE_CREDENTIALS_SECRET` | `local-dev-only-change-before-public-exposure` | Docker Compose | Local Flagsmith warehouse secret (playground only) |
| `SEED_ADMIN_EMAIL` | `admin@dryrun.local` | Seed / Compose | Local Flagsmith admin email created by `seed_demo.py` |
| `SEED_ADMIN_PASSWORD` | `flagsmith-local-dev-pass` | Seed / Compose | Local Flagsmith admin password (override outside localhost) |
| `SEED_ORG_NAME` | `Dry-Run Lab Org` | Seed / Compose | Seeded Flagsmith organisation name |
| `SEED_PROJECT_NAME` | `Dry-Run Lab` | Seed / Compose | Seeded Flagsmith project name |
| `SEED_ENV_NAME` | `Production` | Seed / Compose | Seeded Flagsmith environment name |

---

## Security notes

- **Server key stays server-side:** `FLAGSMITH_SERVER_KEY` is stored in Pydantic `SecretStr`, scrubbed from structured JSON logs by `SecretRedactingFilter`, and never placed in `VITE_*` variables, frontend bundles, error payloads, or fixtures.
- **No client-supplied URLs (SSRF prevention):** No API endpoint accepts a URL, host, or key from the browser. `validate_flagsmith_url` enforces `https://` for any host other than `localhost`, `127.0.0.1`, `::1`, or `FLAGSMITH_ALLOWED_INSECURE_HOSTS`.
- **Bounded requests & responses:** Enforces per-IP rate limiting (`60/min`), JSON body size cap (`1 MB`), CSV upload cap (`2 MB` / `25,000` rows + spreadsheet formula neutralization), `/sync` live fetch throttle (`5s`), outbound Flagsmith timeouts (`3s` connect / `10s` read, 2 retries), and a `5 MB` environment document cap.
- **Security headers & CORS:** Explicit `ALLOWED_ORIGINS` (startup rejects `*`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cache-Control: no-store`, plus `X-Frame-Options: DENY` and CSP on the frontend.
- **Playground secrets warning:** [`docker-compose.yml`](docker-compose.yml) and [`.env.example`](.env.example) intentionally contain local-only playground defaults (`flagsmith-local-dev`, `local-dev-only-change-before-public-exposure`, `flagsmith-local-dev-pass`, `DJANGO_ALLOWED_HOSTS='*'`). **Never expose Flagsmith publicly** without overriding every item listed in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Measured performance and parity

All measurements below are copied directly from [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md), recorded on **2026-11-28** via [`scripts/benchmark.py`](scripts/benchmark.py) against [`backend/app/fixtures/sandbox_environment.json`](backend/app/fixtures/sandbox_environment.json) (4 flags / 4 segments, `seed=42`, `profile=default`, 1 warmup + 3 warm runs per size):

- **Machine:** `Windows-11-10.0.26300-SP0` · `12th Gen Intel(R) Core(TM) i5-12450H (12 logical cores)` · `7.65 GiB` RAM · `Python 3.14.4`
- **Pinned engine packages:** `fastapi==0.141.1`, `flagsmith==6.6.0`, `flagsmith-flag-engine==11.1.2`, `httpx==0.28.1`, `pydantic==2.13.4`, `uvicorn==0.46.0`

| Users | Endpoint | Eval Runs (ms) | Eval Median (ms) | Eval p95 (ms) | HTTP Median (ms) | HTTP p95 (ms) |
|---:|---|---:|---:|---:|---:|---:|
| 1,000 | `POST /simulate` | 62.26, 64.74, 58.34 | 62.26 | 64.49 | 84.35 | 85.06 |
| 1,000 | `POST /diff` | 138.75, 108.86, 118.65 | 118.65 | 136.74 | 138.16 | 158.64 |
| 5,000 | `POST /simulate` | 307.42, 335.07, 337.73 | 335.07 | 337.46 | 415.71 | 451.63 |
| 5,000 | `POST /diff` | 643.00, 690.24, 636.81 | 643.00 | 685.52 | 788.61 | 807.01 |
| 10,000 | `POST /simulate` | 609.42, 597.10, 561.27 | 597.10 | 608.19 | 737.93 | 752.72 |
| 10,000 | `POST /diff` | 1161.68, 1248.37, 1251.96 | 1248.37 | 1251.60 | 1453.22 | 1514.61 |
| 25,000 | `POST /simulate` | 1530.28, 1490.20, 1780.84 | 1530.28 | 1755.78 | 1873.33 | 2252.37 |
| 25,000 | `POST /diff` | 3137.26, 3391.59, 3390.83 | 3390.83 | 3391.51 | 3904.47 | 4122.49 |

*Note: `Eval` is backend `timing_ms` (local flag engine evaluation); `HTTP` is full FastAPI request latency (cohort generation, evaluation, Sankey/Overlap/Diff analytics, linting, and JSON serialization).*

**Parity validation ([`scripts/parity_check.py`](scripts/parity_check.py)):** **0/800 mismatches** (`200/200` synthetic users matched across all 4 flags) against both `Flagsmith(offline_mode=True)` and local Flagsmith OSS `POST /api/v1/identities/`.

---

## Honest limitations

- **Synthetic population:** Simulated users (`user_<seed>_<i>`) are deterministically generated from correlated trait distributions (`country`, `plan`, `device`, `app_version`, `account_age_days`) unless you upload your own CSV cohort. They model trait coverage, not real user behavior.
- **Overlap is interaction risk, not always a bug:** Independent multivariate flags naturally overlap at roughly the product of their exposure rates; segment targeting increases overlap above that baseline. Use the drawer and threshold slider to judge whether pairs truly conflict.
- **Supported segment operators:** [`backend/app/engine.py`](backend/app/engine.py) evaluates `ALL`, `ANY`, and `NONE` rules with Flagsmith operators `EQUAL`, `NOT_EQUAL`, `GREATER_THAN`, `LESS_THAN`, `GREATER_THAN_INCLUSIVE`, `LESS_THAN_INCLUSIVE`, `CONTAINS`, `NOT_CONTAINS`, `REGEX`, `IN`, `IS_SET`, `IS_NOT_SET`, `MODULO`, and `PERCENTAGE_SPLIT` (semver rules require Flagsmith's `:semver` suffix, e.g. `2.5.0:semver`). Unknown operators, invalid regexes, or zero-divisor modulo conditions are neutralized safely to non-matching conditions so simulations never crash.
- **What the simulator does not predict:** Conversion lift, revenue impact, application latency, downstream errors, or client-side SDK polling/caching delays.
- **Stateless in-memory caches:** Snapshot and CSV caches hold up to 8 entries for `SNAPSHOT_TTL_SECONDS` (`900s` default) per process and reset on container restart (the UI automatically re-syncs once on `409 snapshot_expired`).

---

## Project layout

```text
flagsmith-dry-run-lab/
├── .agents/                         # Antigravity rules & /verify workflow
├── .github/workflows/               # CI (ruff, pytest, eslint, tsc, vitest, build, gitleaks) & optional keepalive
├── backend/
│   ├── Dockerfile                   # Non-root Python 3.12.8-slim image (${PORT:-8005})
│   ├── pyproject.toml  requirements.txt
│   ├── app/
│   │   ├── main.py  config.py  schemas.py  errors.py  security.py
│   │   ├── flagsmith_client.py  snapshots.py  cohort.py  csv_cohort.py
│   │   ├── engine.py  mutator.py  linter.py  analytics.py  export_md.py
│   │   └── fixtures/sandbox_environment.json
│   └── tests/                       # Pytest suite + golden PR Markdown test
├── frontend/
│   ├── Dockerfile  nginx/           # Unprivileged Nginx serving Vite build + runtime /config.js
│   ├── openapi.json                 # Exported FastAPI OpenAPI schema
│   ├── package.json  vite.config.ts  tailwind.config.ts
│   └── src/
│       ├── App.tsx  api/client.ts  api/types.gen.ts  state/
│       ├── utils/                   # draftUtils, formatters, variantColors
│       └── components/              # ConnectionBar, PreflightPanel, SankeyFlow,
│                                    # OverlapHeatmap, UserDrawer, WhatIfLab,
│                                    # ExportReportModal, WakeBanner, EmptyState, tabs/
├── scripts/
│   ├── seed_demo.py                 # Idempotent Flagsmith OSS seeder (4 segments, 4 flags)
│   ├── smoke_test.py                # End-to-end HTTP smoke test
│   ├── clean_clone_test.sh  clean_clone_test.ps1
│   ├── benchmark.py  parity_check.py  export_openapi.py  spike_engine.py
│   └── lab.ps1  Dockerfile  requirements.txt
├── docs/
│   ├── SPEC.md  ARCHITECTURE.md  DECISIONS.md  BENCHMARKS.md
│   ├── DEPLOYMENT.md  DEMO_SCRIPT.md  SUBMISSION.md  PROGRESS.md
│   └── screenshots/
├── docker-compose.yml               # Full local stack (Flagsmith + Postgres + seed + API + UI)
├── docker-compose.flagsmith.yml     # Standalone Flagsmith playground stack
├── render.yaml  vercel.json  netlify.toml
├── Makefile  .env.example  .gitleaks.toml  .gitattributes  LICENSE
```

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| `docker compose up --build` fails or Flagsmith exits with OOM on Windows | Docker Desktop RAM below ~4 GB | Increase Docker Desktop / WSL 2 memory limit to at least 4 GB and retry. |
| Port already in use (`8000`, `8005`, or `3000`) | Another local service holds that port | Change `FLAGSMITH_HOST_PORT`, `API_HOST_PORT`, or `UI_HOST_PORT` in `.env` (and update `VITE_API_BASE_URL` / `ALLOWED_ORIGINS` if changing `8005` or `3000`). |
| UI shows **Live off (no server key)** | `FLAGSMITH_SERVER_KEY` is unset or `replace-me`, and `FLAGSMITH_SERVER_KEY_FILE` is absent | Use **Sandbox** mode, run the full Compose stack so `seed` writes `/shared/flagsmith_server_key`, or set a real `ser....` key in `.env`. |
| Live sync fails with `flagsmith_https_required` | Non-local `FLAGSMITH_API_URL` uses `http://` | Switch `FLAGSMITH_API_URL` to `https://...` (only `localhost`, `127.0.0.1`, `::1`, and `FLAGSMITH_ALLOWED_INSECURE_HOSTS` allow HTTP). |
| Live sync fails with `flagsmith_unauthorized` / `403` | Client-side SDK key used instead of Server-side key | In Flagsmith → Environment → API Keys, copy a **Server-side Environment Key**. |
| `409 snapshot_expired` after container restart or >15 min idle | In-memory snapshot cache evicted or TTL expired | The UI automatically re-syncs once; for API callers, read `error.details.fresh_snapshot_id` or call `POST /sync`. |
| Hosted UI spins on initial load | Render free-tier cold start (30–60s) | Wait for `WakeBanner` polling to complete; if it still fails, check Render logs and `ALLOWED_ORIGINS`. |
| CORS error in browser DevTools | `ALLOWED_ORIGINS` missing exact UI origin or has a trailing `/` | Set `ALLOWED_ORIGINS` to the exact origin (e.g. `https://your-app.vercel.app`, no trailing slash, no `*`). |

---

## Contributing and License

Contributions and bug reports are welcome. Before opening a PR, run the verification checks from [`.agents/workflows/verify.md`](.agents/workflows/verify.md):

1. Backend: `ruff check --config pyproject.toml . ../scripts`, `ruff format --check --config pyproject.toml . ../scripts`, `pytest`
2. Frontend: `npm run lint`, `npm run typecheck`, `npm run test -- --run`, `npm run build`
3. Secrets: `gitleaks detect --config .gitleaks.toml --no-git` and `gitleaks detect --config .gitleaks.toml`

Released under the **MIT License** — see [`LICENSE`](LICENSE).
