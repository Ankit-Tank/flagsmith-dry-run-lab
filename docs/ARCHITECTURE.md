# Architecture — Flagsmith Dry-Run Lab

> Verified against the implemented codebase in `backend/app/`, `frontend/src/`, `scripts/`, and deployment manifests as of Phase 10.

---

## 1. System Topology

### Local One-Command Stack (`docker-compose.yml`)

The local stack starts **7 containers** across a shared bridge network and two Docker volumes (`flagsmith_pgdata` and `seed_secrets`):

| Service | Image / Build | Port | Purpose |
|---|---|---|---|
| `postgres` | `postgres:15.5-alpine` | internal `5432` | Flagsmith OSS relational store (`mem_limit: 512m`) |
| `migrate-db` | `flagsmith:2.295.2` (`migrate`) | none | Runs Django schema migrations once `postgres` is healthy |
| `flagsmith` | `flagsmith:2.295.2` (`serve`) | `8000` | Self-hosted Flagsmith OSS API & dashboard |
| `flagsmith-task-processor` | `flagsmith:2.295.2` (`run-task-processor`) | none | Background Flagsmith task runner (`TASK_RUN_METHOD=TASK_PROCESSOR`) |
| `seed` | `scripts/Dockerfile` (`seed_demo.py`) | none | Idempotent bootstrap of org, project, environment, 4 segments, 4 flags, and `/shared/flagsmith_server_key` (`0600`) |
| `simulator-api` | `backend/Dockerfile` | `8005` | Stateless FastAPI backend (`DEFAULT_MODE=${COMPOSE_DEFAULT_MODE:-live}`, reads `/shared/flagsmith_server_key`) |
| `simulator-ui` | `frontend/Dockerfile` | `3000` | Unprivileged Nginx (`nginxinc/nginx-unprivileged:1.27.3-alpine`) serving Vite SPA + runtime `/config.js` |

### Hosted Deployment Topology

- **Frontend (`vercel.json` / `netlify.toml`):** Static React + Vite bundle deployed to Vercel or Netlify with `VITE_API_BASE_URL` pointing to the Render service.
- **Backend (`render.yaml`):** Docker web service (`backend/Dockerfile`, binding `0.0.0.0:${PORT:-8005}`) with `DEFAULT_MODE=sandbox` so the hosted demo requires no external Flagsmith instance.
- **Optional Live Flagsmith:** Self-hosted Flagsmith OSS + Postgres on Railway or Render with overridden secrets, wired exclusively via `FLAGSMITH_API_URL` and `FLAGSMITH_SERVER_KEY` on Render.

---

## 2. Backend Architecture (`backend/app/`)

```text
HTTP Request
  │
  ▼
RequestObservabilityMiddleware  ──► mints/validates X-Request-ID, emits single-line JSON access logs (SecretRedactingFilter)
  │
  ▼
SecurityHeadersMiddleware       ──► X-Content-Type-Options: nosniff, Referrer-Policy, Cache-Control: no-store
  │
  ▼
CORSMiddleware                  ──► explicit ALLOWED_ORIGINS only (GET, POST, OPTIONS; exposes X-Request-ID)
  │
  ▼
BodySizeLimitMiddleware         ──► 1 MB JSON cap (2 MB for POST /cohort/csv), streaming byte counter -> 413 payload_too_large
  │
  ▼
Route Handler + InMemoryRateLimiter (60 req/min/IP -> 429 rate_limit_exceeded)
```

### Module Responsibilities

| Module | Responsibility | Key Implementation Details |
|---|---|---|
| `config.py` | Environment configuration | Pydantic v2 `Settings` with `SecretStr` for `FLAGSMITH_SERVER_KEY`, `FLAGSMITH_SERVER_KEY_FILE` fallback, placeholder key detection, and `*` rejection in `ALLOWED_ORIGINS`. |
| `errors.py` | Uniform error envelope | `AppError` + FastAPI handlers for validation (`422`), HTTP, and unhandled (`500`) errors emitting `{error:{code,message,hint,details?}}` with zero stack traces. |
| `security.py` | Guardrails & observability | `InMemoryRateLimiter`, `LiveSyncThrottle` (5s cooldown), `BodySizeLimitMiddleware`, `SecurityHeadersMiddleware`, `RequestObservabilityMiddleware`, `JsonLogFormatter`, `SecretRedactingFilter`. |
| `flagsmith_client.py` | Read-only Flagsmith HTTP client | Single `GET /api/v1/environment-document/` using `X-Environment-Key`, `validate_flagsmith_url` (HTTPS required outside localhost / `FLAGSMITH_ALLOWED_INSECURE_HOSTS`), 3s connect / 10s read timeouts, 2 connection retries, 5 MB response cap, `follow_redirects=False`. |
| `snapshots.py` | Snapshot builder & LRU cache | `build_snapshot_from_document` parses `features[]`, `segments[]`, `multivariate_flags[]`; `SnapshotCache` stores up to 8 `EnvironmentSnapshot` objects (`raw_document` marked `exclude=True, repr=False`) with `SNAPSHOT_TTL_SECONDS` (900s) and deterministic 16-char SHA-256 `snapshot_id`. |
| `cohort.py` | Synthetic population generator | `generate_cohort` uses `random.Random(seed)` with correlated `plan`, `device`, `country`, `app_version`, and `account_age_days` across `default`, `enterprise_heavy`, and `mobile_heavy` profiles. |
| `csv_cohort.py` | Optional CSV cohort parser & cache | `parse_csv_cohort` enforces UTF-8, max 2 MB, max 25,000 rows, max 50 columns, unique `identifier`; infers `boolean`/`integer`/`float`/`semver`/`string`; neutralizes `= + - @` cells with leading `'` in preview/errors; caches in `CohortCache` (max 8, TTL 900s). |
| `engine.py` | Local Flagsmith flag engine adapter | Pins `flagsmith==6.6.0` (`flagsmith.mappers`) and `flagsmith-flag-engine==11.1.2` (`get_evaluation_result`). Caches compiled `SDKEvaluationContext`, variation lookup, and control map once per snapshot via `_compiled_eval`. Sanitizes unknown operators, malformed `REGEX`, and `0`-divisor `MODULO` rules. |
| `mutator.py` | In-memory What-If draft mutator | `apply_draft` deep-copies `raw_document`, updates `enabled`, auto-normalizes `variation_weights` to `<= 100.0` (control takes remainder), and removes disabled `segment_overrides` entries so users fall back to lower-priority overrides or the environment split. |
| `analytics.py` | Sankey, Overlap & Diff engine | `build_sankey` (`Cohort → Matched segment → Variant`, `> 2 pp` deviation & `>= 15%` total / `>= 25%` exposed override anomalies), `build_overlap_matrix` (symmetric $N \times N$ + 5 deterministic sanitized sample users), `compute_diff` (linear flag-partitioned diff, `Low`/`Moderate`/`High`, `High shock > 30%`, overlap before/after). |
| `linter.py` | Static & simulation preflight linter | Static: `MISSING_VARIATION_KEY`, `RESERVED_CONTROL_KEY`, `VARIATION_WEIGHTS_EXCEED_100`, `FEWER_THAN_TWO_OUTCOMES`. Simulation: `OVERRIDE_DOMINATES_TRAFFIC` (`> 50%` total or exposed), `SPLIT_DEVIATION_HIGH` (`> 2 pp`). |
| `export_md.py` | GitHub PR Markdown renderer | Recomputes diff server-side and renders deterministic Markdown (no wall-clock timestamps or `timing_ms` so identical inputs produce byte-identical output). |
| `main.py` | FastAPI app factory & routes | Exposes `/health`, `/sync`, `/cohort/csv`, `/simulate`, `/diff`, `/export-md`; returns `409 snapshot_expired` (with `details.fresh_snapshot_id`) or `409 cohort_expired` on cache misses. |

---

## 3. Frontend Architecture (`frontend/src/`)

- **Generated Contract Types:** `scripts/export_openapi.py` exports FastAPI's OpenAPI schema to `frontend/openapi.json` without starting a server; `npm run gen:types` runs `openapi-typescript` to generate `frontend/src/api/types.gen.ts`.
- **API Client (`src/api/client.ts`):**
  - Resolves backend URL in precedence order: explicit override → `window.__APP_CONFIG__.API_BASE_URL` (injected at Nginx container startup by `frontend/nginx/40-config.sh`) → `import.meta.env.VITE_API_BASE_URL` → `http://localhost:8005` / `http://127.0.0.1:8005`.
  - Wraps `fetch` with 30s `AbortController` timeouts, 3s `onWakingChange(true)` callback, structured `ApiError` parsing, and one automatic re-sync + retry on `409 snapshot_expired`.
- **State Management (`src/state/appState.ts`, `AppContext.tsx`):**
  - Reducer-backed React Context tracking `health`, `mode`, `snapshot`, `cohort`, `csvCohort`, `simulation`, `syncLint`, `simLint` (merged & deduplicated), `waking`, `isOffline`, and `activeTab`.
  - Treats up to 2 consecutive `/health` `request_timeout` responses (~90s total) as continued cold-start waking (`HEALTH_WAKE_RETRY`), keeping `WakeBanner` visible across Render boots.
  - Auto-syncs and auto-simulates when `mode === "sandbox"` on startup; in `live` mode, waits for explicit user action on **Sync from Flagsmith** and **Run simulation**.
- **Lazy-Loaded Views & Bundle Splitting (`vite.config.ts`):**
  - `PopulationFlowTab`, `OverlapExposureTab`, and `WhatIfLabTab` are loaded with `React.lazy` + `Suspense`.
  - `plotly.js-dist-min` + `react-plotly.js` are split into a dedicated `plotly-vendor` chunk excluded from `index.html` modulepreload links so initial load stays lightweight (`~54 kB` gzipped entry chunk).
- **Security Headers & CSP:**
  - `frontend/nginx/default.conf.template`, `vercel.json`, and `netlify.toml` enforce `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and a Content-Security-Policy (`script-src 'self' 'unsafe-eval'` and `style-src 'self' 'unsafe-inline'` required by `plotly.js-dist-min`).

---

## 4. Deviations from `docs/SPEC.md`

All deviations and extensions beyond `docs/SPEC.md` are logged in [`docs/DECISIONS.md`](DECISIONS.md) and summarized below:

| Area | `docs/SPEC.md` | Actual Implementation | Decision Log |
|---|---|---|---|
| Flag Engine API | Referenced legacy `build_environment_model` | Uses `flagsmith.mappers` (`6.6.0`) + `get_evaluation_result` (`11.1.2`) | Decision #1, #10 |
| Sandbox Fixture Generation | Listed `scripts/export_sandbox_snapshot.py` | `backend/app/fixtures/sandbox_environment.json` authored & parity-checked directly (`0/800` mismatches via `scripts/parity_check.py`) | Decision #17 |
| CSV Cohort Upload | Listed as optional stretch inside `CohortSpec` | Implemented via `POST /cohort/csv` (`csv_cohort.py`), `CohortCache`, `ConnectionBar` upload/preview, and formula neutralization | Decision #15 |
| Linter Rules | Suggested generic weight sum check | 4 verified static rules (`<= 100%` with control remainder) + 2 simulation rules | Decision #8, #11 |
| Snapshot Expiry | Left `409` vs auto-resync open | Backend returns `409 snapshot_expired` with `details.fresh_snapshot_id`; UI auto-resyncs once | Decision #12 |
| Compose Topology | Described 4 logical blocks | Runs 7 containers (`postgres`, `migrate-db`, `flagsmith`, `flagsmith-task-processor`, `seed`, `simulator-api`, `simulator-ui`) with runtime `/config.js` | Decision #13, #17 |
| Hosted Config & Keepalive | Mentioned Render + Vercel/Netlify | Added `render.yaml` (`${PORT:-8005}`), `vercel.json`, `netlify.toml`, disabled-by-default `keepalive.yml`, `verify_deployment.py`, and clean-clone scripts | Decision #16, #17 |

