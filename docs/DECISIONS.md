# Architectural & Engineering Decisions

Log every deviation from `docs/SPEC.md`, file move/rename, API contract adjustment, and benchmark/parity finding here.

## Summary & SPEC Deviations Index

| # | Phase | Topic | Status vs `docs/SPEC.md` |
|---|---|---|---|
| 1–9 | Phase 0 | Foundation decisions (engine discovery, 2 modes / no BYO-URL, sandbox default, honest free-tier copy, `--with-warehouse` optional, terminology, measured benchmarks, verified linter semantics, OpenAPI TS codegen) | Baseline (`SPEC.md` §2) |
| 10 | Phase 1–2 | Pinned `flagsmith==6.6.0` mappers + `flagsmith-flag-engine==11.1.2`, `:semver` suffix, segment override mapping | Resolves `SPEC.md` §2 #1 |
| 11 | Phase 3 | Verified 4 static + 2 simulation-aware linter rules grounded in `docs.flagsmith.com` & `flag_engine` | Resolves `SPEC.md` §2 #8 |
| 12 | Phase 3 | `409 snapshot_expired` with `fresh_snapshot_id`, segment override removal on `false`, `MigrationItem` `"from"`/`"to"` aliases | Resolves `SPEC.md` §7 open choice |
| 13 | Phase 7 | 7-service Docker Compose networking (`FLAGSMITH_ALLOWED_INSECURE_HOSTS=flagsmith`), runtime `/config.js`, Plotly CSP | Extends `SPEC.md` §3, §9 |
| 14 | Phase 8 | `_compile_snapshot_eval` optimization, `0/800` 200-user parity, zero prod CVEs, scoped `.gitleaks.toml` | Resolves `SPEC.md` §10 #7 |
| 15 | Phase 8 | Optional stretch `POST /cohort/csv` (`csv_cohort.py`), `CohortSpec.cohort_id`, CSV formula neutralization | Extends `SPEC.md` §§6–7 |
| 16 | Phase 9 | `${PORT:-8005}` Render binding, `HEALTH_WAKE_RETRY` (~90s cold start), `"Live off (no server key)"` UI hint, static host CSP | Extends `SPEC.md` §3, §10 |
| 17 | Phase 10 | Layout & artifact reconciliation (`sandbox_environment.json` parity-verified without `export_sandbox_snapshot.py`, `docs/ARCHITECTURE.md`, `netlify.toml`, `verify_deployment.py`, `clean_clone_test.*`) | Resolves `SPEC.md` §5 layout |

## Entry Template

```markdown
### YYYY-MM-DD — <Short Decision Title>
- **Decision:** What was decided.
- **Reason:** Why this choice was made (constraints, findings, or risks).
- **Impact:** Files, contracts, limitations, or behavior affected.
```

---

## Baseline Decisions (from `docs/SPEC.md` §2)

### 2026-11-28 — 1. Discover Flag Engine API via Phase 1 Spike
- **Decision:** Do not assume any `flagsmith-flag-engine` API (`build_environment_model` / `get_identity_feature_states`). Pin an exact version and discover the API by inspecting the installed package (and `flagsmith.mappers` if useful).
- **Reason:** The engine API changed across major versions (`EnvironmentModel.model_validate` in v6; `get_evaluation_result(context)` in v7).
- **Impact:** `scripts/spike_engine.py`, `backend/app/engine.py`, and `backend/requirements.txt` will lock versions and call patterns after Phase 1 verification.

### 2026-11-28 — 2. Two Modes Only (Live and Offline Sandbox); No Client-Supplied URLs
- **Decision:** Support only **Live** (configured via backend env) and **Offline Sandbox** modes. Reject any client-supplied Flagsmith URL or host on the backend.
- **Reason:** Fetching arbitrary user-supplied URLs from a public backend creates an SSRF vulnerability and encourages pasting server keys into a third-party app. Local Docker users can still point `.env` at their own instance.
- **Impact:** `POST /sync` accepts only `{ "mode": "live" | "sandbox" }` (`docs/SPEC.md` §7, §9).

### 2026-11-28 — 3. Sandbox Default on Hosted Link
- **Decision:** Default `DEFAULT_MODE` to `sandbox`; treat live Flagsmith as optional with graceful degradation.
- **Reason:** Free-tier hosted Flagsmith instances can sleep, expire, or run out of RAM; sandbox mode guarantees the demo cannot fail during judging.
- **Impact:** `.env.example`, backend startup configuration, and frontend `ConnectionBar` / `WakeBanner` UX.

### 2026-11-28 — 4. Honest Hosting & Free-Tier Claims
- **Decision:** Never claim `"$0 forever"`. State `"runs on free tiers; sandbox needs no Flagsmith"`.
- **Reason:** Hosted free tiers (such as Railway trials and expiring free Postgres instances) have time and resource limits.
- **Impact:** `README.md`, UI copy, and submission materials.

### 2026-11-28 — 5. Optional Warehouse Flag in Seed Script
- **Decision:** Make warehouse connection in `scripts/seed_demo.py` optional (`--with-warehouse`, off by default).
- **Reason:** The simulator never queries the experimentation warehouse; skipping it avoids heavy pipeline dependencies and reduces setup risk.
- **Impact:** `scripts/seed_demo.py` and local Docker Compose setup.

### 2026-11-28 — 6. "Overlap Exposure" and "Synthetic Population" Terminology
- **Decision:** Name the N×N matrix **Overlap Exposure** (not "Collision Heatmap") and always refer to simulated users as a **synthetic population** (never real users).
- **Reason:** Independent flags hash independently so baseline overlap approximates the product of exposure rates; overlap indicates interaction risk rather than an automatic bug, and all users are synthetically generated.
- **Impact:** UI labels, chart tooltips, `README.md`, `docs/SPEC.md`, and video script.

### 2026-11-28 — 7. Measure First, Then Quote Numbers
- **Decision:** Publish only directly measured evaluation timings and counts, and validate parity against the Flagsmith SDK/API on a sample of users.
- **Reason:** Unverified performance or parity claims hurt credibility.
- **Impact:** `scripts/spike_engine.py`, backend `timing_ms` responses, `README.md`, and UI metrics.

### 2026-11-28 — 8. Verify Flagsmith Multivariate Weight Semantics Before Linting
- **Decision:** Verify exact Flagsmith multivariate weight semantics in Flagsmith documentation and a seeded environment document before finalizing linter rules (e.g., whether variation total must not exceed 100% with control taking the remainder).
- **Reason:** Shipping an inaccurate linter rule (such as assuming variation weights alone sum to 100%) would flag valid Flagsmith configurations as errors.
- **Impact:** `backend/app/linter.py` and `backend/tests/`.

### 2026-11-28 — 9. Generate TypeScript Types from FastAPI OpenAPI Schema
- **Decision:** Generate `frontend/src/api/types.gen.ts` from the FastAPI OpenAPI schema using `openapi-typescript` instead of maintaining hand-written TypeScript interfaces.
- **Reason:** Prevents schema drift between backend Pydantic models and frontend API consumers.
- **Impact:** `frontend/src/api/types.gen.ts`, `frontend/package.json` scripts, and CI checks.

---

## Phase 1 & Phase 2 Findings

### 2026-11-28 — 10. Flag Engine Decision (`flagsmith` 6.6.0 Mappers + `flagsmith-flag-engine` 11.1.2)
- **Decision:** Pin `flagsmith==6.6.0` and `flagsmith-flag-engine==11.1.2`. Build the `SDKEvaluationContext` **once** per cohort evaluation using `flagsmith.mappers.map_environment_document_to_context(doc)` (plus `map_environment_document_to_identity_overrides_segments(doc)` when `identity_overrides` exist), then build each synthetic user's context with `map_context_and_identity_data_to_context(base_ctx, identifier, traits)` and evaluate using `flag_engine.engine.get_evaluation_result(identity_ctx)`.
- **Reason:** Inspecting the installed packages confirmed `flagsmith-flag-engine==11.1.2` uses `EvaluationContext` + `get_evaluation_result` (replacing legacy `build_environment_model` / `get_identity_feature_states`). In `flag_engine.segments.evaluator`:
  - Segment overrides that force a fixed `feature_state_value` preserve `reason="TARGETING_MATCH; segment=<segment_name>"` with `variant=None`, so `backend/app/engine.py` maps resolved non-control values back to the matching variation key and extracts `matched_segment` from `reason`.
  - Semver rules in Flagsmith require the `:semver` suffix (e.g. `"2.5.0:semver"`) per `flag_engine.utils.semver.is_semver`.
  - `scripts/spike_engine.py` verified parity on 25 synthetic users against `Flagsmith(offline_mode=True, offline_handler=LocalFileHandler(...))` and measured 46.89 ms (n=1,000) and 491.22 ms (n=10,000) across 4 flags.
- **Impact:** `backend/requirements.txt`, `backend/pyproject.toml`, `backend/app/engine.py`, `backend/app/fixtures/sandbox_environment.json`, and `scripts/spike_engine.py`.

---

## Phase 3 Decisions

### 2026-11-28 — 11. Verified Flagsmith Multivariate Linter Rules
- **Decision:** Implement static and simulation-aware linter rules in `backend/app/linter.py` grounded directly in Flagsmith's Experimentation & Multivariate documentation (`docs.flagsmith.com`) and `flag_engine==11.1.2` (`flag_engine.segments.evaluator.get_flag_result_from_context`):
  1. `MISSING_VARIATION_KEY` (`error`): Variation missing an explicit non-empty `multivariate_feature_option.key` (Flagsmith experimentation records zero exposures without a key, and `flag_engine` returns `variant=None`).
  2. `RESERVED_CONTROL_KEY` (`error`): Explicit variation key set to `"control"`, which is reserved for the flag's default baseline value.
  3. `VARIATION_WEIGHTS_EXCEED_100` (`error`): Sum of variation `percentage_allocation` values exceeds `100.0`. Totals `<= 100.0` are valid because `control` receives `max(0, 100 - sum(variation_weights))`.
  4. `FEWER_THAN_TWO_OUTCOMES` (`warn`): Multivariate flag with fewer than two positive-weight outcomes (counting `control` when `control_weight > 0` plus variations with `weight > 0`).
  5. `OVERRIDE_DOMINATES_TRAFFIC` (`warn`, simulation-aware): A segment override absorbs more than `50%` of total cohort traffic or more than `50%` of exposed (non-control) traffic when forcing a non-control variant.
  6. `SPLIT_DEVIATION_HIGH` (`warn` when unexplained by overrides, `info` when explained by active overrides, simulation-aware): Observed variant share deviates by more than `2.0` percentage points from target weights.
- **Reason:** Re-verified against `docs.flagsmith.com` experimentation/multivariate guides (CLI `--key`, reserved `control`, percentage allocation remainder) and `flag_engine.segments.evaluator.get_flag_result_from_context` source code. Unverified rules were excluded.
- **Impact:** `backend/app/linter.py`, `backend/app/mutator.py`, and `backend/tests/test_linter.py`.

### 2026-11-28 — 12. Cache-Miss `409 snapshot_expired`, Segment Override Deactivation & Migration Aliases
- **Decision:**
  1. **Cache miss / unknown `snapshot_id`:** `/simulate`, `/diff`, and `/export-md` return HTTP `409` with `error.code = "snapshot_expired"` and `error.details = {"fresh_snapshot_id": "<id>", "source": "<mode>"}` after refreshing a snapshot into `SnapshotCache` (using `DEFAULT_MODE`, falling back to sandbox if live is unavailable).
  2. **Segment override disabling in `DraftChange.segment_overrides`:** Setting `segment_overrides[segment] = False` (`"disabled"`) removes that flag's override from the segment in the deep-copied document so matched users fall back to lower-priority overrides or the environment split (matching `docs/SPEC.md` §11). Segment keys may be segment `name` or stringified `id`.
  3. **API `MigrationItem` JSON keys:** `MigrationItem` exposes `"from"` and `"to"` via Pydantic field aliases (`populate_by_name=True`) to match `docs/SPEC.md` §6 (`{flag, from, to, count}`), using `"disabled"` when `enabled=False`.
- **Reason:** Makes snapshot expiration explicit and self-healing for callers while keeping What-If override removal faithful to Flagsmith's segment fallback behavior and `docs/SPEC.md` §§6–7.
- **Impact:** `backend/app/errors.py`, `backend/app/schemas.py`, `backend/app/mutator.py`, `backend/app/analytics.py`, and `backend/app/main.py`.

---

## Phase 7 Decisions

### 2026-11-28 — 13. Docker Compose Networking, Runtime `/config.js`, and Plotly CSP
- **Decision:**
  1. Set `FLAGSMITH_ALLOWED_INSECURE_HOSTS=flagsmith` in `docker-compose.yml` for `simulator-api` alongside `FLAGSMITH_API_URL=http://flagsmith:8000` and `FLAGSMITH_SERVER_KEY_FILE=/shared/flagsmith_server_key`.
  2. Serve `simulator-ui` on port `3000` using non-root `nginxinc/nginx-unprivileged:1.27.3-alpine`, writing runtime `window.__APP_CONFIG__.API_BASE_URL` into `/config.js` at container start (`frontend/nginx/40-config.sh`) while keeping `resolveApiBaseUrl` precedence `override > window.__APP_CONFIG__ > VITE_API_BASE_URL > localhost fallback`.
  3. Include `'unsafe-eval'` in `script-src` and `'unsafe-inline'` in `style-src` of the Nginx `Content-Security-Policy` header because `plotly.js-dist-min` contains `new Function(...)` shader/regl helpers and injects inline SVG styles.
- **Reason:** Allows internal HTTP container-to-container Flagsmith sync inside Docker Compose without disabling the SSRF/HTTPS guard for external hosts, lets one immutable UI container image run locally or hosted via `API_BASE_URL`, and ensures Plotly charts render cleanly under strict CSP.
- **Impact:** `docker-compose.yml`, `frontend/Dockerfile`, `frontend/nginx/`, `frontend/index.html`, `frontend/public/config.js`, and `frontend/src/api/client.ts`.

---

## Phase 8 Decisions

### 2026-11-28 — 14. Evaluation Optimizations, 200-User Parity, and Dependency Audit
- **Decision:**
  1. Cache the compiled `SDKEvaluationContext`, variation lookup, and control map once per `EnvironmentSnapshot` via `_compiled_eval` (`PrivateAttr`), construct per-user trait dicts and `EvalRow.model_construct(...)` without per-user Pydantic validation overhead, and partition `compute_diff` row comparisons by flag.
  2. Keep `vitest@3.2.7` in `frontend` `devDependencies` (never bundled into `frontend/dist` or the Nginx container) rather than forcing a breaking major upgrade to `vitest@5.1.2`; production dependencies (`npm audit --omit=dev` and `pip-audit` on `backend/requirements.txt` + `scripts/requirements.txt`) have **0 known vulnerabilities**.
  3. Scope `.gitleaks.toml` allowlists strictly to the two documented placeholder lines in `.env.example` and local `.venv` / `node_modules` paths for `--no-git` directory scans.
- **Reason:** Cuts 25k `/simulate` evaluation median to `1530.28 ms` (`p95=1755.78 ms`) and `/diff` evaluation median to `3390.83 ms` (`p95=3391.51 ms`) with **0/800 mismatches** (`200/200` users matched across all 4 flags) against both `Flagsmith(offline_mode=True)` and local Flagsmith OSS `POST /api/v1/identities/`, while preserving zero runtime vulnerabilities and strict secret scanning.
- **Impact:** `backend/app/schemas.py`, `backend/app/engine.py`, `backend/app/analytics.py`, `scripts/benchmark.py`, `scripts/parity_check.py`, `docs/BENCHMARKS.md`, and `.gitleaks.toml`.

### 2026-11-28 — 15. Optional CSV Cohort Upload API Extension (Task 9)
- **Decision:** Add `POST /cohort/csv` (raw UTF-8 `text/csv`, max 2 MB, max 25,000 rows) returning a server-cached `cohort_id`, column types, and 5 formula-escaped preview rows; extend `CohortSpec` with optional `cohort_id: str | None = None`, `CohortSummary` with `source: "synthetic" | "csv"` (default `"synthetic"`), and `SimUserTraits` with `ConfigDict(extra="allow")` and optional synthetic defaults.
- **Reason:** Supports custom CSV user cohorts across `/simulate`, `/diff`, and `/export-md` without breaking any existing v1 contract payloads or adding external dependencies (`python-multipart`).
- **Impact:** `backend/app/csv_cohort.py`, `backend/app/schemas.py`, `backend/app/engine.py`, `backend/app/main.py`, `frontend/openapi.json`, `frontend/src/api/types.gen.ts`, and `frontend/src/components/ConnectionBar.tsx`.

---

## Phase 9 Decisions

### 2026-11-28 — 16. Hosted Deployment Port Binding, Cold-Start Polling & Static CSP
- **Decision:**
  1. Update `backend/Dockerfile` `CMD` and `HEALTHCHECK` to bind `${PORT:-8005}` instead of hardcoding `8005`, so local `docker-compose.yml` keeps port `8005` while Render's injected `$PORT` binds cleanly.
  2. Extend `AppContext` `checkHealth` to treat up to 2 consecutive `request_timeout` (`408`) responses as continued cold-start waking (`HEALTH_WAKE_RETRY`), keeping `WakeBanner` visible and continuing the 5s `/health` poll across 30–60s Render wakes (~90s max) instead of aborting with an error toast at 30s. Immediate `network_error` failures still surface `EmptyState("backend-unreachable")` immediately.
  3. Surface a visible `"Live off (no server key)"` badge (`id="live-mode-hint"`) beside the `Live | Sandbox` toggle in `ConnectionBar` when `live_available` is `false` (preserving `title` and `aria-describedby`).
  4. In static `vercel.json` and `netlify.toml` headers, allow `connect-src 'self' https: http://localhost:8005 http://127.0.0.1:8005` because static host headers cannot interpolate `VITE_API_BASE_URL` dynamically like Nginx `envsubst`.
- **Reason:** Ensures zero-config compatibility with Render Docker web services and Vercel/Netlify static hosting while keeping Sandbox mode instant and self-healing across free-tier cold starts.
- **Impact:** `backend/Dockerfile`, `render.yaml`, `vercel.json`, `netlify.toml`, `frontend/src/state/appState.ts`, `frontend/src/state/AppContext.tsx`, `frontend/src/components/ConnectionBar.tsx`, `frontend/src/components/EmptyState.tsx`, `frontend/src/api/client.ts`, and `docs/DEPLOYMENT.md`.

---

## Phase 10 Decisions

### 2026-11-28 — 17. Repository Layout & Artifact Reconciliation Against `docs/SPEC.md`
- **Decision:** Reconcile `docs/SPEC.md` §5 and `docs/ARCHITECTURE.md` with the final repository artifacts:
  1. `backend/app/fixtures/sandbox_environment.json` was authored directly to match `scripts/seed_demo.py` and verified for `0/800` evaluation parity via `scripts/parity_check.py`, making the planned `scripts/export_sandbox_snapshot.py` script unnecessary.
  2. Document the 7-service `docker-compose.yml` topology (`postgres`, `migrate-db`, `flagsmith`, `flagsmith-task-processor`, `seed`, `simulator-api`, `simulator-ui`), `docker-compose.flagsmith.yml`, `Makefile`, and `scripts/lab.ps1`.
  3. Document additional operational & verification artifacts: `netlify.toml`, `.github/workflows/keepalive.yml`, `scripts/verify_deployment.py`, `scripts/clean_clone_test.sh`, `scripts/clean_clone_test.ps1`, `docs/ARCHITECTURE.md`, `docs/DEMO_SCRIPT.md`, and `docs/SUBMISSION.md`.
- **Reason:** Keeps documentation strictly faithful to the code and files actually built and verified without inventing unused scripts or modifying `docs/SPEC.md` retroactively.
- **Impact:** `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and `README.md`.


---

## Pre-Submission Review Decisions

### 2026-11-28 — 18. Hardening Pass From Full Project Review
- **Decision:**
  1. `/simulate`, `/diff`, `/export-md` and CSV parsing run in a threadpool behind an `asyncio.Semaphore` (`MAX_CONCURRENT_SIMULATIONS`, default 2) so a 25k diff no longer freezes `/health` or other requests (measured: `/health` ~0.1–0.27 s during a 25k `/diff`, previously blocked ~5.5 s).
  2. `X-Forwarded-For` is ignored unless `TRUSTED_PROXY_HOPS` > 0 (then the Nth entry from the right is used). Previously a client could send a fresh header per request and bypass the per-IP limit (300/300 requests succeeded at limit 5). The limiter now also prunes stale keys and caps tracked keys at 10,000.
  3. `MAX_COHORT_SIZE` is now enforced (`422 cohort_too_large`) for synthetic and CSV cohorts and advertised as `max_cohort_size` on `/health` (additive v1 contract change); the UI clamps its slider/presets to it. `render.yaml` sets `10000`, `MAX_CONCURRENT_SIMULATIONS=1`, `TRUSTED_PROXY_HOPS=1` for 512 MB free tiers.
  4. On a snapshot cache miss in live mode, `LiveSyncThrottle` is consulted before refetching Flagsmith.
  5. CSV traits with conflicting types (e.g. numeric `country`, negative `account_age_days`) return `422` (`csv_invalid_trait_value`, with row number) instead of `500`; well-known string traits are coerced to strings.
  6. `DEVIATION_EXPLAINED_BY_OVERRIDE` / linter `SPLIT_DEVIATION_HIGH (info)` are only emitted when users outside every override match the configured split within 2 pp; otherwise `DEVIATION_SAMPLE_NOISE` / `warn`.
  7. Segment Breakdown (UI + PR export) states that a user counts in every segment they match; the golden export file was regenerated.
  8. Frontend ignores stale `/simulate` responses (sequence guard). Compose publishes ports on `127.0.0.1` only; `seed_demo.py` default password matches Compose; CI installs dev extras strictly and builds both Docker images.
- **Reason:** Issues found by measurement during the pre-submission review; none change evaluation results (`0/800` parity unaffected).
- **Impact:** `backend/app/{main,config,security,csv_cohort,analytics,linter,schemas,export_md}.py`, `backend/tests/*`, `frontend/src/state/*`, `frontend/src/components/{ConnectionBar,WhatIfLab}.tsx`, `frontend/openapi.json`, `frontend/src/api/types.gen.ts`, `docker-compose.yml`, `render.yaml`, `.github/workflows/ci.yml`, `scripts/seed_demo.py`, `.env.example`, `README.md`.


### 2026-11-29 — 19. Frontend Visual Redesign (Presentation Layer Only)
- **Decision:**
  1. New design system: palette `#BAF91A` / `#E2FF99` / `#876DFF` on `#101312`, glass cards, floating bottom tab dock, bento "control deck", Hanken Grotesk 400/500 bundled via `@fontsource` (Neue Montreal is commercial; it stays first in the font stack if licensed).
  2. Plotly (`plotly.js-dist-min`, `react-plotly.js`) removed and replaced by custom SVG/HTML visuals: `FlowDiagram` (card-node Sankey with animated flow particles), constellation overlap map plus matrix pills, `BlastGauge` and `MigrationBars`. Test ids (`flow-node`, `flow-link`, `overlap-node-*`, `overlap-link-*`, `heatmap-cell-*`) and accessible names are kept or documented; text alternatives remain.
  3. Because Plotly was the only reason for `'unsafe-eval'`, it is dropped from the CSP in `nginx/default.conf.template`, `vercel.json` and `netlify.toml` (verified: built app runs under that CSP with no console errors).
  4. Animations respect `prefers-reduced-motion`.
- **Reason:** Requested total visual transformation. Backend, API contract, calculations, state management and Flagsmith integration are untouched.
- **Impact:** `frontend/src/**` (components, `index.css`, `tailwind.config.ts`, tests), `frontend/package.json`, CSP configs, docs. Supersedes the Plotly CSP part of #13. Main JS is `184 kB` (`58 kB` gzip) versus a 4.8 MB Plotly chunk before.
  5. Brand mark (`LogoMark`, `public/logo.svg` favicon), a once-per-session intro splash (`IntroSplash`, skipped under `prefers-reduced-motion`) and staggered `.rise` entrance animations; `samples/demo_cohort_2000_users.csv` added as a demo upload.
