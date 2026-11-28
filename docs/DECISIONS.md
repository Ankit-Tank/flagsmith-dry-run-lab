# Architectural & Engineering Decisions

Log every deviation from `docs/SPEC.md`, file move/rename, API contract adjustment, and benchmark/parity finding here.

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
