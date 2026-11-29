# Progress — Flagsmith Dry-Run Lab

Track 3 Hackathon Entry (Toggle Wars — Build on Open Source Flagsmith).

## Phase Checklist

- [x] **Phase 0: Foundation**
  - [x] Directory layout per `docs/SPEC.md` §5 (`.gitkeep` in empty leaf dirs; `docs/SPEC.md` untouched)
  - [x] `AGENTS.md` with summary, Track 3 scope, stack/ports, working protocol, security, honesty, and DoD
  - [x] `.agents/rules/security.md` and `.agents/rules/code-style.md` (`trigger: always_on`)
  - [x] `.agents/workflows/verify.md` (`/verify` command, under 12,000 chars)
  - [x] `.gitignore`, `.gitattributes`, `LICENSE` (MIT), `.gitleaks.toml`
  - [x] `.env.example` with commented placeholders
  - [x] `.github/workflows/ci.yml` (backend, frontend, secret-scan, docker-compose validation)
  - [x] `docs/PROGRESS.md` and `docs/DECISIONS.md` (with 9 SPEC §2 decisions)
  - [x] `README.md` stub
  - [x] Phase 0 verification pass
- [x] **Phase 1: Flagsmith+Seed+Engine spike** *(offline spike + fixture + decision completed; live Docker seeding deferred until Phase 7)*
  - [x] `backend/app/fixtures/sandbox_environment.json` matching SPEC §11 (`checkout_flow`, `pricing_layout`, `onboarding_tour`, `dark_mode_v2`; zero real secrets)
  - [x] `scripts/spike_engine.py` verifying parity against `Flagsmith(offline_mode=True)` (25 users) and local benchmark (`n=1000`: 46.89 ms; `n=10000`: 491.22 ms)
  - [x] `docs/DECISIONS.md` Decision #10 (`ENGINE API DECISION`: `flagsmith==6.6.0` + `flagsmith-flag-engine==11.1.2`)
- [x] **Phase 2: Backend core**
  - [x] `backend/requirements.txt` & `backend/pyproject.toml` (pinned deps, Ruff `py312` config, pytest config)
  - [x] `backend/app/config.py` (`pydantic-settings`, `SecretStr`, `FLAGSMITH_SERVER_KEY_FILE`, explicit `ALLOWED_ORIGINS`)
  - [x] `backend/app/schemas.py` & `backend/app/errors.py` (SPEC §§6–7 models & `{error:{code,message,hint}}` handlers)
  - [x] `backend/app/flagsmith_client.py` (read-only `GET /api/v1/environment-document/`, timeouts, 2 connection retries, 5 MB cap, HTTPS guard, error mapping)
  - [x] `backend/app/snapshots.py` (thread-safe LRU max 8 + TTL cache with canonical SHA-256 `snapshot_id`)
  - [x] `backend/app/cohort.py` (deterministic `random.Random(seed)` generator with correlated traits)
  - [x] `backend/app/engine.py` (one-time context mapping, segment override & missing/disabled/unknown-op handling, `benchmark_evaluate`)
  - [x] `backend/app/linter.py` (Phase 2 stub hook) & `backend/app/security.py` (rate limiter, body size limit, live-sync throttle, log redaction)
  - [x] `backend/app/main.py` (`GET /health`, `POST /sync`, CORS, security middleware)
  - [x] `backend/tests/` (`33 passed` with `pytest`, `ruff check` & `ruff format --check` clean)

### Phase 2 Walkthrough & Verification Commands

Run backend lint, tests, and local server from `backend/` (activating `backend\.venv`):

```powershell
cd backend
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\ruff.exe format --check .
.\.venv\Scripts\pytest.exe -v
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8005
```

Probe `/health` and `/sync` in sandbox mode:

```bash
curl -s http://127.0.0.1:8005/health
curl -s -X POST http://127.0.0.1:8005/sync \
  -H "Content-Type: application/json" \
  -d '{"mode":"sandbox"}'
```
- [x] **Phase 3: Analytics+Linter+What-If API**
  - [x] `backend/app/mutator.py` (`apply_draft` on deep copy, weight auto-normalization `<= 100` with control remainder, segment override deactivation, validation errors for unknown flags/variations/segments)
  - [x] `backend/app/analytics.py` (`build_sankey` Cohort → Segment → Variant with deviation/override anomalies, symmetric `build_overlap_matrix` with 5 deterministic sample users, `compute_diff` with migrations, segment shock breakdown, and before/after overlap)
  - [x] `backend/app/linter.py` (4 verified static rules grounded in `docs.flagsmith.com` + 2 simulation-aware rules: `OVERRIDE_DOMINATES_TRAFFIC`, `SPLIT_DEVIATION_HIGH`)
  - [x] `backend/app/export_md.py` (deterministic GitHub PR Markdown report + footer)
  - [x] `backend/app/main.py` (`POST /simulate`, `POST /diff`, `POST /export-md`, per-IP rate limiting, `409 snapshot_expired` with `details.fresh_snapshot_id`)
  - [x] `backend/app/schemas.py`, `backend/app/errors.py`, `backend/app/engine.py`, `docs/DECISIONS.md` (#11–#12)
  - [x] `backend/tests/` (`53 passed`, golden file `tests/golden/export_pr_default.md`, `ruff check` & `ruff format --check` clean; 25k `/simulate` measured at `2653.82 ms`)

### Phase 3 Walkthrough & Curl Examples (Sandbox Fixture)

Start the backend from `backend/` (`uvicorn app.main:app --host 127.0.0.1 --port 8005`), then run:

```bash
# 1. Sync the bundled sandbox environment and capture snapshot_id
curl -s -X POST http://127.0.0.1:8005/sync \
  -H "Content-Type: application/json" \
  -d '{"mode":"sandbox"}'

# 2. Simulate 1,000 synthetic users (snapshot_id: a01ba973e7669596)
curl -s -X POST http://127.0.0.1:8005/simulate \
  -H "Content-Type: application/json" \
  -d '{
    "snapshot_id": "a01ba973e7669596",
    "cohort": {"size": 1000, "seed": 42, "profile": "default"},
    "overlap_threshold": 15.0
  }'

# 3. What-If diff: disable enterprise_users override on checkout_flow
curl -s -X POST http://127.0.0.1:8005/diff \
  -H "Content-Type: application/json" \
  -d '{
    "snapshot_id": "a01ba973e7669596",
    "cohort": {"size": 1000, "seed": 42, "profile": "default"},
    "draft": {
      "checkout_flow": {
        "segment_overrides": {"enterprise_users": false}
      }
    }
  }'

# 4. Export deterministic GitHub PR Markdown report for the same draft
curl -s -X POST http://127.0.0.1:8005/export-md \
  -H "Content-Type: application/json" \
  -d '{
    "snapshot_id": "a01ba973e7669596",
    "cohort": {"size": 1000, "seed": 42, "profile": "default"},
    "draft": {
      "checkout_flow": {
        "segment_overrides": {"enterprise_users": false}
      }
    }
  }'
```
- [x] **Phase 4: Frontend foundation**
  - [x] `scripts/export_openapi.py` (offline FastAPI OpenAPI schema export to `frontend/openapi.json` without starting a server) & `npm run gen:types` (`openapi-typescript` → `frontend/src/api/types.gen.ts`)
  - [x] `frontend/package.json` & `frontend/package-lock.json` (pinned React 18, Vite 6, TypeScript 5 `strict`, Tailwind CSS 3, ESLint 9, Vitest 3 + React Testing Library)
  - [x] `frontend/src/api/client.ts` (`health`, `sync`, `simulate`, `diff`, `exportMd`, `ApiError` envelope parser, 30s `AbortController` timeouts, 3s cold-start `waking` callback, single automatic re-sync on `409 snapshot_expired`)
  - [x] `frontend/src/state/appState.ts` & `frontend/src/state/AppContext.tsx` (React Context + `useReducer`, polite `/health` retries while waking, merged & deduplicated `/sync` + `/simulate` lint findings, zero global singletons or sensitive `localStorage`)
  - [x] Dark DevTools UI shell: `ConnectionBar`, `PreflightPanel`, `WakeBanner`, `EmptyState`, `ErrorToast`, and keyboard-accessible tabs (`Population Flow`, `Overlap Exposure`, `What-If Lab`) lazy-loaded via `React.lazy` + `Suspense`
  - [x] Frontend verification (`eslint .`, `tsc --noEmit`, `vitest --run`: `13 passed` across 5 files, `vite build` clean)

### Phase 4 Walkthrough & Verification Commands

Regenerate the OpenAPI schema and TypeScript API types without starting a server:

```powershell
.\backend\.venv\Scripts\python.exe scripts\export_openapi.py
npm --prefix frontend run gen:types
```

Run the backend on port `8005` and the Vite frontend dev server on port `3000`:

```powershell
# Terminal 1 — backend (from repo root or backend/)
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8005

# Terminal 2 — frontend dev server (port 3000)
cd frontend
npm run dev
```

Run all frontend checks (`lint`, `typecheck`, `vitest`, `build`):

```powershell
cd frontend
npm run lint
npm run typecheck
npm run test -- --run
npm run build
```
- [x] **Phase 5: Sankey+Heatmap**
  - [x] `frontend/package.json` & `frontend/vite.config.ts` (`react-plotly.js@4.1.0` + `plotly.js-dist-min@4.3.1` pinned; `plotly-vendor` split into async chunk and excluded from `index.html` modulepreloads)
  - [x] `frontend/src/components/PlotlyChart.tsx` & `PlotlyPlot.tsx` (lazy-loaded Plotly wrapper with dark theme tokens, responsive `ResizeObserver` handling, skeleton fallback, and `sr-only` text-alternative slot)
  - [x] `frontend/src/utils/variantColors.ts` & `frontend/src/utils/formatters.ts` (consistent per-variant color palette with neutral gray `control`, `"XX.X% - N,NNN users"` and `"+X.X pp"` formatters, label truncation)
  - [x] `frontend/src/components/SankeyFlow.tsx` & `PopulationFlowTab.tsx` (flag selector, 3-column `Cohort → Matched segment → Variant` Sankey, `"Highlight anomalies"` toggle, segment attribution caption, Target vs Observed table with sampling-noise guidance)
  - [x] `frontend/src/components/OverlapHeatmap.tsx`, `UserDrawer.tsx` & `OverlapExposureTab.tsx` (`N × N` heatmap with amber-to-red risk scale, client-side `1–60%` threshold slider, `"Collision risk"` callouts, distinct diagonal own-exposure cells, accessible matrix table, and `aria-modal` right-side drawer with focus trap, `Escape` close, and focus restoration)
  - [x] `frontend/src/state/AppContext.tsx`, `App.tsx` & `EmptyState.tsx` (automatic Sandbox sync on initial load + automatic simulation after Sandbox sync, plus `no-multivariate` creation instructions and `1×1` `single-multivariate` guidance)
  - [x] Verification: `eslint .` & `tsc --noEmit` clean; Vitest `22 passed` across 9 files (using captured backend fixture `frontend/src/test/fixtures/sandbox_simulate.json`); `vite build` clean (`index` initial JS chunk `163.19 kB` / `52.07 kB` gzip; `plotly-vendor` lazy chunk `4,800.21 kB` / `1,490.06 kB` gzip); backend `ruff` clean & `53 passed`

### Phase 5 Walkthrough & Demo Moment Commands

Start the backend (`port 8005`) and frontend (`port 3000`) in two terminals:

```powershell
# Terminal 1 — backend (from repo root)
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8005

# Terminal 2 — frontend dev server (from repo root)
cd frontend
npm run dev
```

To inspect the **demo moment** (`checkout_flow` × `pricing_layout` glowing overlap cell):
1. Open `http://localhost:3000` in your browser.
2. Because Sandbox mode is active by default, the app automatically calls `/health` → `/sync` → `/simulate` (`10,000` synthetic users, seed `42`, `default` profile) so **Population Flow** renders immediately for `checkout_flow` (showing `enterprise_users` overriding `1,501` users to `variant_a` with `+11.8 pp` deviation).
3. Click the **Overlap Exposure** tab to view the `3 × 3` heatmap. At the default `15%` threshold, the `checkout_flow × pricing_layout` cell glows amber-red at **`29.4% - 2,937 users`** (exact `29.37%`), and **Collision risk** flags all 3 pairs.
4. Drag the **Risk threshold** slider to `28%` to isolate `checkout_flow × pricing_layout` client-side (zero API calls), then click that cell (or **Inspect 5 users**) to open the **UserDrawer** showing colliding synthetic users such as `user_42_10` (`plan: enterprise`, `country: IN-BOM`, `checkout_flow: variant_a`, `pricing_layout: variant_b`). Press `Escape` to close the drawer and return focus to the cell.
5. Verify all checks and production bundle sizes:

```powershell
cd frontend
npm run lint
npm run typecheck
npm run test -- --run
npm run build
```
- [x] **Phase 6: What-If Lab**
  - [x] `frontend/src/state/appState.ts`, `frontend/src/state/AppContext.tsx` & `frontend/src/api/client.ts` (`runDiff`, `exportMarkdown`, `MigrationItem`/`SegmentImpact` type exports, preserving `409 snapshot_expired` single auto-resync and `WakeBanner` integration)
  - [x] `frontend/src/utils/draftUtils.ts` (weight normalization `<= 100%` with live `control` remainder, interactive slider adjustment, `DraftChange` builder, `9.9 / 10 / 30 / 30.1` KPI severity classification, top-12 migration cap + `Other` bucket, overlap delta calculation, filename builder, and SPEC §11 demo preset detection)
  - [x] `frontend/src/components/WhatIfLab.tsx`, `frontend/src/components/ExportReportModal.tsx` & `frontend/src/components/tabs/WhatIfLabTab.tsx` (two-pane Draft Editor & Impact Readout, permanent browser-only badge, accessible sliders with `aria-valuenow`, segment override switches, leading-edge debounce + `No changes to simulate` guard, Hero KPI card, stacked Plotly migration chart + table, Segment Breakdown with `High shock`, Overlap before/after delta, measured `timing_ms`, and plain-text monospace PR Markdown modal with Copy + fallback and `.md` Download)
  - [x] Frontend & backend verification: `eslint .` & `tsc --noEmit` clean; Vitest `35 passed` across 11 files (`draftUtils.test.ts` 6 tests + `WhatIfLab.test.tsx` 7 tests + all Phase 4/5 tests); `vite build` clean (`index` `164.10 kB` / `52.22 kB` gzip, `WhatIfLabTab` `32.31 kB` / `9.18 kB` gzip, `plotly-vendor` `4,800.21 kB` / `1,490.06 kB` gzip); `backend/tests/test_simulate_diff_api.py` (`5 passed`, including `test_phase6_demo_draft_sandbox_blast_radius_and_deterministic_export` measuring `4,773` impacted users / `47.73%` High, `checkout_flow × pricing_layout` overlap drop `29.37% → 9.55%`, `2510.58 ms`, and byte-identical `/export-md` across two requests)

### Phase 6 Walkthrough & Demo Reproduction Steps

Start the backend (`port 8005`) and frontend (`port 3000`) in two terminals:

```powershell
# Terminal 1 — backend (from repo root)
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8005

# Terminal 2 — frontend dev server (from repo root)
cd frontend
npm run dev
```

Exact clicks to reproduce the **What-If Lab demo moment** against Sandbox (`10,000` synthetic users, seed `42`, `default` profile):
1. Open `http://localhost:3000` in your browser and wait for the automatic Sandbox `/sync` and `/simulate` to finish.
2. Click the **What-If Lab** tab (`tabpanel-what-if-lab`). Confirm the permanent badge **"Draft stays in your browser. Nothing is written to Flagsmith."** is visible and **Simulate Blast Radius** is disabled with the **"No changes to simulate"** hint.
3. Click **Try the demo** in the top bar. This selects `checkout_flow`, sets `variant_a` to `10.0%` and `variant_b` to `10.0%` (`control: 80.0%`, moving from `50/50` to `80/20`), and toggles `enterprise_users` to **"Override disabled"** (`false`).
4. Click **Simulate Blast Radius**. The Impact Readout displays:
   - **Blast Radius KPI:** **`4,773 users`** (`47.7%` / exact `47.73%`), **`◆ High (>30%)`**, and measured evaluation timing (e.g., `2510.58 ms` in the TestClient integration check).
   - **Variant Migrations:** Stacked Plotly bar chart and table showing `variant_b -> control` (`2,105`), `variant_a -> control` (`1,687`), and `variant_a -> variant_b` (`981`).
   - **Segment Breakdown:** `enterprise_users` marked **`▲ High shock`**.
   - **Overlap Before vs After:** `checkout_flow × pricing_layout` drops from **`29.4% (2,937)`** to **`9.6% (955)`** (`-19.8 pp`, **`Risk resolved`**).
5. Click **Export PR report** to open the plain-text monospace Markdown modal, then click **Copy Markdown** (copies to clipboard) or **Download .md** (saves `dry-run-checkout_flow-seed-42.md`).

Verify frontend checks from `frontend/`:

```powershell
npm run lint
npm run typecheck
npm run test -- --run
npm run build
```
- [x] **Phase 7: Docker one-command**
  - [x] `backend/Dockerfile` & `backend/.dockerignore` (multi-stage `python:3.12.8-slim`, `/opt/venv`, non-root UID `10001`, `/health` `HEALTHCHECK`, `uvicorn` on `0.0.0.0:8005`)
  - [x] `frontend/Dockerfile`, `frontend/.dockerignore`, `frontend/nginx/default.conf.template`, `frontend/nginx/40-config.sh`, `frontend/public/config.js`, `frontend/index.html`, & `frontend/src/api/client.ts` (multi-stage `node:20.18.1-alpine` -> unprivileged `nginxinc/nginx-unprivileged:1.27.3-alpine` on port `3000`, SPA fallback, `gzip`, security headers + CSP, runtime `/config.js` from `API_BASE_URL`)
  - [x] `scripts/seed_demo.py`, `scripts/smoke_test.py`, & `scripts/Dockerfile` (idempotent Flagsmith OSS bootstrap writing server key `0600` to shared volume `/shared/flagsmith_server_key`; end-to-end smoke test for `/health`, `/sync` sandbox + live, `/simulate`, `/diff`)
  - [x] `docker-compose.yml`, `Makefile`, `scripts/lab.ps1`, `.env.example`, `.gitattributes`, & `docs/DECISIONS.md` (#13)
  - [x] Verification: `docker compose config -q` **passed**; `ruff check` & `ruff format --check` clean across `backend/` and `scripts/`; `backend/tests/test_config.py` (`4 passed`, including placeholder fallback to `FLAGSMITH_SERVER_KEY_FILE`); frontend `eslint`, `tsc --noEmit`, `vitest` (`36 passed` across 11 files), & `vite build` clean; `gitleaks` clean. Live Docker Compose validation passed end-to-end:
    - **Measured image sizes:** `flagsmith-dry-run-lab-simulator-ui` (`85.5 MB`), `flagsmith-dry-run-lab-seed` (`192 MB`), `flagsmith-dry-run-lab-simulator-api` (`241 MB`), `postgres:15.5-alpine` (`345 MB`), `flagsmith:2.295.2` (`540 MB`).
    - **Measured cold start (`reset` → `up`):** `136.21s` through Postgres healthy, `migrate-db`, `flagsmith` healthy, `seed` idempotent bootstrap, `simulator-api` healthy, and `simulator-ui` HTTP 200 (`/config.js` + CSP/security headers).
    - **Idempotent re-run & smoke (`seed` rerun + `lab.ps1 up` + `lab.ps1 smoke`):** `[OK] /health` (`engine=11.1.2, default_mode=live, live_available=True`), `[OK] /sync (sandbox)`, `[OK] /sync (live)`, `[OK] /simulate` (`94.11 ms` warm / `239.88 ms` cold), `[OK] /diff` (`494` impacted / `49.4% High`, `192.31 ms`).

### Phase 7 Walkthrough & Windows PowerShell Commands

From the repository root (`f:\flagsmith-dry-run-lab`), ensure Docker Desktop is running, then run:

```powershell
# 1. Copy example env (no edits required; no secrets committed)
Copy-Item .env.example .env

# 2. Validate compose config and build/start the full stack
.\scripts\lab.ps1 config
.\scripts\lab.ps1 up

# 3. Inspect measured image sizes and running container health
docker compose images
docker compose ps

# 4. Run end-to-end smoke test (sandbox + live sync, simulate, and demo diff)
.\scripts\lab.ps1 smoke

# 5. Verify clean cold-start from scratch (wipes volumes and re-seeds idempotently)
.\scripts\lab.ps1 reset
.\scripts\lab.ps1 up
.\scripts\lab.ps1 smoke
```

Expected smoke output once containers are healthy:
- `[OK] /health: engine=..., default_mode=live, live_available=True`
- `[OK] /sync (sandbox): ...` and `[OK] /sync (live): ...`
- `[OK] /simulate: size=1000, flags=3, ...`
- `[OK] /diff: impacted_users=..., migrations=..., ...`
- `Smoke test PASSED.`

Access local services while running:
- **Dry-Run Lab UI:** `http://localhost:3000`
- **Simulator API:** `http://localhost:8005/docs`
- **Flagsmith OSS:** `http://localhost:8000`
- [x] **Phase 8: Hardening+Benchmarks**
  - [x] **Security & Observability (`backend/app/security.py`, `backend/app/main.py`, `backend/tests/test_security.py`, `backend/tests/test_observability.py`):**
    - `SecurityHeadersMiddleware` enforcing `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store` on all API responses (plus Nginx header verification against `frontend/nginx/default.conf.template`).
    - `RequestObservabilityMiddleware` + `JsonLogFormatter` emitting single-line JSON access logs with `request_id` (`X-Request-ID` echoed/minted and exposed via CORS), `duration_ms`, `status_code`, and dynamic `SecretRedactingFilter` across loggers and root handlers.
    - `BodySizeLimitMiddleware` hardened for streaming/chunked payloads (`413 payload_too_large`), OpenAPI schema assertions confirming zero client-supplied URL/host/key fields, per-IP `429` rate limit checks, and HTTPS/host SSRF guard tests.
  - [x] **SPEC §10 Edge-Case Suite (`backend/tests/test_edge_cases.py`, `backend/app/engine.py`):**
    - Added deterministic tests for all 19 SPEC §10 edge cases (empty env, no multivariate flags, 1×1 matrix, disabled flags, zero variations, weights > 100, missing keys, ~100% override, zero-size segment, min/max/over-max cohort sizes, same seed determinism, unknown/expired `409` snapshots, upstream 401/403/404/timeout/invalid JSON, unknown document fields, zero denominators, unchanged draft, removed flag draft, unsupported/malformed segment operators, long flag names).
    - Fixed `_sanitize_rules` in `backend/app/engine.py` to safely neutralize malformed `REGEX` patterns and `0`-divisor `MODULO` rules.
  - [x] **Benchmarks & Parity (`scripts/benchmark.py`, `scripts/parity_check.py`, `docs/BENCHMARKS.md`, `docs/DECISIONS.md` #14):**
    - Safe optimizations (`_compile_snapshot_eval` cached once per `EnvironmentSnapshot`, zero per-user `model_dump()`/`resolve_trait_values()` allocations, `EvalRow.model_construct(...)`, flag-partitioned `compute_diff`) verified bit-identical against uncached reference evaluation.
    - **Measured Benchmark Table (3 warm runs after 1 warmup, `sandbox_environment.json`, `seed=42`, `profile=default`):**

| Users | Endpoint | Eval Median (ms) | Eval p95 (ms) | HTTP Median (ms) | HTTP p95 (ms) |
|---:|---|---:|---:|---:|---:|
| 1,000 | `POST /simulate` | 61.67 | 64.20 | 80.32 | 82.56 |
| 1,000 | `POST /diff` | 118.72 | 121.10 | 153.93 | 154.93 |
| 5,000 | `POST /simulate` | 323.25 | 336.89 | 398.64 | 407.74 |
| 5,000 | `POST /diff` | 631.25 | 648.31 | 746.00 | 760.59 |
| 10,000 | `POST /simulate` | 591.42 | 697.15 | 727.44 | 855.75 |
| 10,000 | `POST /diff` | 1422.37 | 1462.07 | 1659.81 | 1706.98 |
| 25,000 | `POST /simulate` | 1593.76 | 1698.68 | 1949.68 | 2098.53 |
| 25,000 | `POST /diff` | 3192.51 | 3211.75 | 3809.86 | 3890.61 |

    - **200-User Parity (`scripts/parity_check.py`):** **0/800 mismatches** (`200/200` users matched across all 4 flags) against both `Flagsmith(offline_mode=True)` and local Flagsmith OSS `POST /api/v1/identities/`.
  - [x] **Dependencies & Secrets (`.gitleaks.toml`):**
    - `pip-audit` (`backend/requirements.txt`, `scripts/requirements.txt`): **0 known vulnerabilities**.
    - `npm audit --omit=dev` (`frontend`): **0 vulnerabilities** (`vitest@3.2.7` dev-only advisories documented in `docs/DECISIONS.md` #14).
    - `.gitleaks.toml` scoped strictly to `.env.example` placeholder lines and local `.venv` / `node_modules` paths; `gitleaks` clean across working tree and all 8 commits.
  - [x] **Accessibility & UX Robustness (`frontend/src/accessibility.test.tsx`, `frontend/src/App.test.tsx`):**
    - Added `prefers-reduced-motion: reduce` support, WCAG AA `text-zinc-400` contrast fixes, slider `aria-valuenow`/`aria-valuetext` attributes, heading hierarchy (`<h2>` above `<h3>`), offline detection + retry, and one-click `"Use Sandbox instead"` fallback on Live sync failure; `axe-core` passes across all views with 0 violations.
  - [x] **Optional Stretch — CSV Cohort Upload (`backend/app/csv_cohort.py`, `backend/tests/test_csv_cohort.py`, `ConnectionBar.tsx`, `UserDrawer.tsx`, `docs/DECISIONS.md` #15):**
    - `POST /cohort/csv` (max 2 MB, max 25,000 rows, UTF-8 only, conservative `bool`/`int`/`float`/`semver`/`str` inference, row-level duplicate & missing-identifier errors, `= + - @` plain-text handling and apostrophe escaping on echoed previews/errors/samples/exports).
    - Frontend `ConnectionBar` CSV upload, 5-row escaped preview table, `"Using uploaded CSV (N users)"` indicator, `"Reset to synthetic"` button, and dynamic traits in `UserDrawer`.
  - [x] **Phase 8 Verification Summary:**
    - **Backend:** `ruff check` & `ruff format --check` clean (33 files); `pytest --cov=app`: **76 passed, 94% coverage**.
    - **Frontend:** `eslint`, `tsc --noEmit`, & `vite build` clean; `vitest --run`: **41 passed across 12 test files**.
    - **Live Compose Smoke & Headers:** `scripts/smoke_test.py` **PASSED** (`sandbox` + `live` sync, `/simulate`, `/diff`); live API & Nginx security headers verified; `gitleaks` clean.

### Phase 8 Walkthrough & Verification Commands

```powershell
# 1. Backend lint, format check, and full pytest suite with coverage
cd backend
.\.venv\Scripts\ruff.exe check --config pyproject.toml . ..\scripts
.\.venv\Scripts\ruff.exe format --check --config pyproject.toml . ..\scripts\benchmark.py ..\scripts\parity_check.py
.\.venv\Scripts\pytest.exe --cov=app --cov-report=term-missing -q
cd ..

# 2. Frontend lint, typecheck, Vitest (including axe-core), and build
cd frontend
npm run lint
npm run typecheck
npm run test -- --run
npm run build
cd ..

# 3. Benchmarks, 200-user parity, secret scan, and Compose smoke test
.\backend\.venv\Scripts\python.exe scripts\benchmark.py
.\backend\.venv\Scripts\python.exe scripts\parity_check.py --mode offline
gitleaks detect --config .gitleaks.toml --no-git
gitleaks detect --config .gitleaks.toml
```
- [x] **Phase 9: Deployment**
  - [x] `backend/Dockerfile` (`${PORT:-8005}` runtime/healthcheck compatibility) & `render.yaml` (`flagsmith-dry-run-lab-api` Docker web service, `plan: free`, `healthCheckPath: /health`, `DEFAULT_MODE=sandbox`, `MAX_COHORT_SIZE=25000`, `RATE_LIMIT_PER_MINUTE=60`, `ALLOWED_ORIGINS` placeholder, and `sync: false` for `FLAGSMITH_API_URL` and `FLAGSMITH_SERVER_KEY`)
  - [x] `vercel.json` & `netlify.toml` (SPA rewrites, security headers + CSP, asset caching, `VITE_API_BASE_URL` setup, zero secrets in `frontend/dist`)
  - [x] `docs/DEPLOYMENT.md` (click-by-click Render, Vercel/Netlify, `ALLOWED_ORIGINS` CORS wiring, optional Railway/Render Flagsmith OSS with required secret/credential overrides and `seed_demo.py`, incognito verification checklist, and troubleshooting table)
  - [x] `.github/workflows/keepalive.yml` (optional `/health` keep-alive workflow, disabled by default unless `vars.RENDER_HEALTH_URL` is configured, documenting Render/GitHub limits)
  - [x] `scripts/verify_deployment.py` & `backend/tests/test_verify_deployment.py` (verifies UI, `/health`, CORS origin allow/reject, sandbox `/sync` & `/simulate`, and scans response bodies for key-like patterns)
  - [x] UI hosted-readiness fixes (`AppContext.tsx`, `appState.ts`, `ConnectionBar.tsx`, `EmptyState.tsx`, `client.ts`): keeps `WakeBanner` visible and polls `/health` across >30s cold-start timeouts (up to 2 automatic retries / ~90s), and displays a visible `"Live off (no server key)"` explanation alongside the `aria-describedby` tooltip when `live_available` is `false`
  - [x] Verification: `ruff check` & `ruff format --check` clean; backend `pytest`: **79 passed**; frontend `eslint`, `tsc --noEmit`, `vitest`: **42 passed across 12 files**, & `vite build` clean (`index` `172.50 kB` / `54.26 kB` gzip, `plotly-vendor` lazy `4,800.21 kB` / `1,490.06 kB` gzip, zero secrets in `frontend/dist`); `gitleaks` clean.

### Phase 9 Walkthrough & Manual Dashboard Steps

Runs on free tiers; sandbox mode needs no Flagsmith instance. After pushing Phase 9 to GitHub, complete these manual steps in each dashboard (see [docs/DEPLOYMENT.md](DEPLOYMENT.md) for click-by-click details):

1. **Render Dashboard (Backend API):**
   - **New +** → **Blueprint** → select your repository → deploy `render.yaml` (`flagsmith-dry-run-lab-api`).
   - For Sandbox-only mode, leave `FLAGSMITH_API_URL` and `FLAGSMITH_SERVER_KEY` blank (or `replace-me`) when prompted for `sync: false` vars.
   - Wait for **Live** status and copy your backend URL (`https://<your-render-service>.onrender.com`).
2. **Vercel or Netlify Dashboard (Frontend UI):**
   - Import the same repository (keep Vercel Root Directory `.` so `vercel.json` applies, or keep Netlify Base directory blank so `netlify.toml` applies).
   - Add **only** `VITE_API_BASE_URL=https://<your-render-service>.onrender.com` (never add `FLAGSMITH_SERVER_KEY`).
   - Deploy and copy your exact UI origin (`https://<your-ui-origin>`).
3. **Render Dashboard (CORS Wiring):**
   - Open `flagsmith-dry-run-lab-api` → **Environment** → set `ALLOWED_ORIGINS` to your exact UI origin (no trailing slash, no `*`) → **Save Changes** and redeploy.
4. *(Optional)* **Railway or Render (Self-Hosted Flagsmith OSS for Live mode):**
   - Deploy `postgres:15.5-alpine` + `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` (`migrate`, `serve`, `run-task-processor`), override all playground defaults (`DJANGO_SECRET_KEY`, `WAREHOUSE_CREDENTIALS_SECRET`, DB password, `DJANGO_ALLOWED_HOSTS`, `FLAGSMITH_DOMAIN`, and seed admin credentials), run `scripts/seed_demo.py`, and set `FLAGSMITH_API_URL` + `FLAGSMITH_SERVER_KEY` in Render only.
5. *(Optional)* **GitHub Repository Variables (Keep-Alive):**
   - Only if needed during judging, add `RENDER_HEALTH_URL=https://<your-render-service>.onrender.com/health` under **Settings → Secrets and variables → Actions → Variables** (disabled by default otherwise).
6. **Verify Hosted Deployment:**
   - Run `.\backend\.venv\Scripts\python.exe scripts\verify_deployment.py --ui-url https://<your-ui-origin> --api-url https://<your-render-service>.onrender.com` and complete the incognito checklist in `docs/DEPLOYMENT.md`.
- [x] **Phase 10: Docs+Video+Submit**
  - [x] Rewrote [`README.md`](../README.md) with all 20 required sections in exact order: title/pitch, CI + stack badges, screenshots, live/video placeholders, "The problem", "What it does", "How Flagsmith is used" (with "Delete Flagsmith test"), exact Quickstart (`git clone`, `cp .env.example .env`, `docker compose up --build`), Windows notes, Hosted/Sandbox mode, "Use it with your own Flagsmith", SPEC §3 architecture diagram, API table, full configuration table, security notes, measured benchmarks/parity copied strictly from `docs/BENCHMARKS.md`, honest limitations (synthetic population, interaction risk, exact supported operators from `backend/app/engine.py`), project layout, troubleshooting table, and contributing/MIT license.
  - [x] Created [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) verified against the implemented codebase (`docker-compose.yml` 7-container topology, middleware stack, `csv_cohort.py`, `_compile_snapshot_eval`, runtime `/config.js`, and SPEC deviations table) and updated [`docs/DECISIONS.md`](DECISIONS.md) with Summary index + Decision #17.
  - [x] Created [`docs/DEMO_SCRIPT.md`](DEMO_SCRIPT.md) (2.5-minute timestamped storyboard `0:00–2:30` with exact click paths, `seed=42`, `10,000` users, on-screen text suggestions, and pre-recording checklist).
  - [x] Captured 4 real UI screenshots into [`docs/screenshots/`](screenshots/README.md) (`01-population-flow.png`, `02-overlap-heatmap-drawer.png`, `03-whatif-diff-lab.png`, `04-pr-export-modal.png`) and documented optional `05-flagsmith-oss-flags.png` capture instructions.
  - [x] Created [`scripts/clean_clone_test.sh`](../scripts/clean_clone_test.sh) and [`scripts/clean_clone_test.ps1`](../scripts/clean_clone_test.ps1) and verified clean-clone execution (`Copy-Item .env.example .env`, `docker compose up -d --build`, `scripts/smoke_test.py`, full teardown; executed with `-FlagsmithHostPort 18000` because host port `8000` was occupied by an unrelated container).
  - [x] Created [`docs/SUBMISSION.md`](SUBMISSION.md) submission checklist (Track 3 only, Flagsmith star, public repo, README, video, incognito demo verification, solo entry, >=90 min before Nov 29 2026 8:00 PM IST, confirmation screenshot).
  - [x] Completed full secrets & git history audit (`gitleaks` over all 10 commits + working tree: 0 leaks; zero `.env` or `.env.seed` history; `.gitleaksignore` verified as a false-positive heading in commit `27c9b9bc`).

### Phase 10 Final Verification Table

| Check | Command | Result | Observed Details |
|---|---|---|---|
| Backend ruff check | `backend\.venv\Scripts\ruff.exe check --config backend\pyproject.toml backend scripts` | **PASS** | All checks passed (exit `0`) |
| Backend ruff format | `backend\.venv\Scripts\ruff.exe format --check --config backend\pyproject.toml backend scripts` | **PASS** | `39 files already formatted` |
| Backend pytest | `backend\.venv\Scripts\pytest.exe backend -q` | **PASS** | `79 passed` in `30.34s` *(run outside Windows sandbox due to `TestClient` localhost `_fallback_socketpair`)* |
| Frontend lint | `npm --prefix frontend run lint` | **PASS** | `eslint .` clean |
| Frontend typecheck | `npm --prefix frontend run typecheck` | **PASS** | `tsc --noEmit` clean |
| Frontend unit & a11y tests | `npm --prefix frontend run test -- --run` | **PASS** | `42 passed` across `12` test files (`axe-core` clean) |
| Frontend build | `npm --prefix frontend run build` | **PASS** | `index` `172.50 kB` (`54.26 kB` gzip), `plotly-vendor` lazy `4,800.21 kB` (`1,490.06 kB` gzip) |
| Docker Compose config | `docker compose config -q` | **PASS** | Validated with exit `0` |
| Clean-clone Compose + Smoke | `scripts\clean_clone_test.ps1 -FlagsmithHostPort 18000` | **PASS** | `[OK] /health` (`engine=11.1.2, default_mode=live, live_available=True`), `[OK] /sync (sandbox)`, `[OK] /sync (live)`, `[OK] /simulate` (`123.9 ms`), `[OK] /diff` (`483` impacted / `48.3% High`, `217.2 ms`), `Smoke test PASSED.` |
| Secret scan (full history) | `gitleaks detect --config .gitleaks.toml --verbose` | **PASS** | `10 commits scanned`, `1.10 MB`, `no leaks found` |
| Secret scan (working tree) | `gitleaks detect --config .gitleaks.toml --no-git --verbose` | **PASS** | `1.75 MB`, `no leaks found` |
| Committed `.env` check | `git log --all --full-history -- .env .env.seed` | **PASS** | `0` commits touching `.env` or `.env.seed` |

### Phase 10 Walkthrough & Remaining Manual Actions

#### What Was Verified
1. Rewrote `README.md`, authored `docs/ARCHITECTURE.md`, `docs/DEMO_SCRIPT.md`, `docs/SUBMISSION.md`, and `docs/screenshots/README.md`, and reconciled `docs/DECISIONS.md` (#17).
2. Captured 4 crisp 1440px UI screenshots in `docs/screenshots/` (`01-population-flow.png` through `04-pr-export-modal.png`) from the running Sandbox build.
3. Ran `scripts/clean_clone_test.ps1` end-to-end against Docker Desktop (`-FlagsmithHostPort 18000` due to host port `8000` occupancy), confirming clean clone → `.env` copy → full 7-container Compose build/seed → `smoke_test.py` pass → volume & temp-dir teardown.

#### Manual Actions Remaining for You
1. **Deploy hosted demo (optional Live or Sandbox-default):** Follow [`docs/DEPLOYMENT.md`](DEPLOYMENT.md) to deploy Render (`render.yaml`) + Vercel/Netlify (`vercel.json` / `netlify.toml`), wire `ALLOWED_ORIGINS` and `VITE_API_BASE_URL`, and verify with `scripts/verify_deployment.py` in an Incognito browser window.
2. **Capture Flagsmith OSS intro screenshot (optional) & record 2.5m demo video:** Follow [`docs/DEMO_SCRIPT.md`](DEMO_SCRIPT.md) (`seed=42`, `10,000` users, `Default` profile; optionally capture `docs/screenshots/05-flagsmith-oss-flags.png`), paste the exported PR report into a real GitHub PR preview, and upload the 1080p video.
3. **Update `README.md` placeholders & push:** Replace the `[TBD ...]` **Live Demo** and **Demo Video** URLs at the top of [`README.md`](../README.md), commit all Phase 10 files (`"phase 10: add docs, screenshots, clean-clone test, and submission checklist"`), push to `main`, and verify the GitHub Actions CI badge turns green.
4. **Submit before deadline:** Complete [`docs/SUBMISSION.md`](SUBMISSION.md) (tick **ONLY Track 3**, star `Flagsmith/flagsmith`, confirm public repo & solo registration) at least **90 minutes before Nov 29, 2026, 8:00 PM IST** (by **6:30 PM IST**) and save a screenshot of the confirmation.


## Pre-Submission Review Pass

Full review and hardening pass completed (see `docs/DECISIONS.md` #18). Verified: backend `93 passed`, `ruff check` + `ruff format --check` clean, frontend `45 passed` (13 files), `tsc --noEmit` and ESLint clean, `vite build` OK. Note: re-running `docker compose up` re-seeds and resets Flagsmith UI edits to the seeded defaults.


## UI/UX Redesign Pass

Complete visual redesign (see `docs/DECISIONS.md` #19). Verified: `tsc --noEmit`, ESLint clean, frontend `44 passed` (12 files), `vite build` OK, app loads under the strict CSP (no `unsafe-eval`) with zero console errors at 1440 px and 390 px. Backend untouched.
