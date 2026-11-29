# Flagsmith Blast-Radius Simulator ("Dry-Run Lab") — Reference Spec

> Save this file in your repo as `docs/SPEC.md` BEFORE running any Antigravity prompt. Every prompt in the roadmap tells Antigravity to read it, so it is the single source of truth for scope, contracts and decisions.

Hackathon: Toggle Wars (WeMakeDevs x Flagsmith). **Track 3 only: Build on Open Source Flagsmith.** Solo entry. Deadline: Nov 29, 2026, 8:00 PM IST.

---

## 1. What this project is

**One-line pitch:** Flagsmith previews a flag for one identity at a time. The Dry-Run Lab shows what a flag or segment change does to a whole synthetic population of 1k–25k users *before* you ship it, without touching production.

**How it works:**
1. The backend fetches Flagsmith's single *Environment Document* (`GET /api/v1/environment-document/` with the `X-Environment-Key` server-side key), or loads a bundled sandbox copy.
2. It generates a deterministic synthetic user population and evaluates every user locally with Flagsmith's own flag engine (same hashing and segment logic as production).
3. It builds three views plus a guardrail, entirely in memory, with zero writes to Flagsmith:
   - **Population Flow** (Sankey): Cohort → Segment → Variant
   - **Overlap Exposure Heatmap** (N×N): which concurrent multivariate flags hit the same users
   - **What-If Diff Lab**: edit a *draft copy* of the config (toggles, weights, segment overrides), see who flips, export a Markdown report for a GitHub PR
   - **Preflight Linter**: flags known configuration footguns before launch

**Track 3 scoring this targets:** Use of Flagsmith 25% (passes the "Delete Flagsmith" test: without the Environment Document and flag engine nothing works), Impact 25% (one sharp developer pain point), Creativity 25%, Demo video 25%. Track 3 specifically rewards a followable README, sane defaults and working examples.

**Explicitly out of scope:** Track 1 (real A/B test, credible intervals), Track 2 (agent operating Flagsmith), Track 4 (Agent Skill). Do not build live experiments, warehouse analytics, agents, MCP usage or CLI skills. Do not tick those tracks on the form.

**Do not duplicate existing Flagsmith features:** Slack/Datadog/Grafana/etc. integrations, native stale-flag detection, Edge Proxy.

---

## 2. Decisions that differ from the original brief (and why)

| # | Original brief | Decision | Reason |
|---|---|---|---|
| 1 | Use `build_environment_model` + `get_identity_feature_states` from `flagsmith-flag-engine` | **Do not assume any engine API.** Pin a version and discover the API by reading the installed package. | The engine changed: `build_environment_model` was replaced by `EnvironmentModel.model_validate` in v6, and v7 replaced the old per-identity functions with a single `get_evaluation_result(context)`. The Flagsmith Python SDK also ships `flagsmith.mappers` that convert an environment document into an evaluation context. |
| 2 | 3 modes: Live, BYO-URL, Offline Sandbox | **2 modes: Live and Offline Sandbox.** No user-supplied URLs on the hosted backend. | A public backend that fetches arbitrary URLs is an SSRF risk and invites people to paste server keys into a third-party app. Anyone can still point the *local* Docker stack at their own instance via `.env`. |
| 3 | Live mode is the default | **Sandbox is the default on the hosted link.** Live is optional and gracefully degrades. | Free-tier Flagsmith hosting is fragile (trials expire, small RAM). The sandbox cannot break during judging. |
| 4 | "$0 live deployment" | Never claim "$0 forever". Say "runs on free tiers; sandbox needs no Flagsmith". | Railway is a time-limited trial; Render's free Postgres expires. |
| 5 | Seed script connects the experimentation warehouse | Warehouse connection is **optional** (`--with-warehouse`, off by default). | The simulator never reads the warehouse. Skipping it avoids a 4 GB+ pipeline and cuts risk. |
| 6 | "Collision Heatmap", "10,000 real users" | Name it **Overlap Exposure**. Always say **synthetic population**. | Independent flags hash independently, so overlap is roughly the product of exposure rates; overlap is *interaction risk*, not automatically a bug. Users are synthetic, not real. |
| 7 | "Evaluates 10k users in under 1 second", "matches production 100%" | **Measure, then quote.** Publish only measured numbers. Validate parity against the Flagsmith SDK/API for a sample. | Unverified claims hurt credibility with judges. |
| 8 | Linter: "weights must sum to 100%" | Verify the real semantics in the Flagsmith docs first. | In Flagsmith, multivariate variation percentages are allocated and the remainder goes to the control (the flag's default value). The rule is likely "variation total must not exceed 100", with control share = remainder. Do not ship a wrong rule. |
| 9 | Custom types by hand | Generate TypeScript types from the FastAPI OpenAPI schema. | Prevents frontend/backend contract drift. |

---

## 3. Architecture

```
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

**Statelessness:** no application database. The backend keeps a small in-process cache of the last environment snapshots (keyed by `snapshot_id`, TTL-limited). On a cache miss the backend re-fetches (live) or reloads the fixture (sandbox) and returns the new `snapshot_id`. Flagsmith's own Postgres exists only inside the Flagsmith container.

**Zero pollution:** the simulator only ever issues one `GET` to Flagsmith. All What-If edits are applied to a deep copy of the document in memory.

---

## 4. Technology stack

| Layer | Choice | Notes |
|---|---|---|
| Backend | Python 3.12, FastAPI, Uvicorn, Pydantic v2, httpx | Auto OpenAPI at `/docs` |
| Evaluation | `flagsmith-flag-engine` (+ `flagsmith` SDK mappers if useful) | **Pin exact versions.** Version and API are decided by the Phase 1 spike |
| Rate limiting | `slowapi` (or small in-memory limiter) | Protects the public endpoint |
| Backend quality | ruff, pytest, pytest-cov, mypy (lenient) | |
| Frontend | React 18, Vite, TypeScript, Tailwind CSS | |
| Charts | Custom SVG/HTML components (`FlowDiagram`, `OverlapHeatmap`, `ImpactVisuals`) | Sankey, overlap map, gauge and bars with no chart dependency (see DECISIONS #19) |
| Types | `openapi-typescript` generated from FastAPI schema | |
| Frontend tests | Vitest + React Testing Library; optional Playwright smoke test | |
| Packaging | Docker, Docker Compose | Primary Track 3 deliverable |
| CI | GitHub Actions: lint, test, build, gitleaks, `docker compose config` | |
| Hosting | Vercel or Netlify (UI), Render (API), optional Railway/Render (Flagsmith) | |
| Tooling | Antigravity (Agent Manager, Planning mode, `AGENTS.md`, `.agents/rules`, `.agents/workflows`) | |

---

## 5. Repository layout

```
flagsmith-dry-run-lab/
├── AGENTS.md                    # rules for Antigravity (auto-loaded)
├── .agents/
│   ├── rules/                   # project rules (one .md per topic)
│   └── workflows/verify.md      # /verify slash command
├── docker-compose.yml           # Flagsmith + Postgres + simulator-api + simulator-ui
├── .env.example                 # committed; real .env is gitignored
├── .gitignore  .gitleaks.toml  LICENSE (MIT)  README.md
├── docs/
│   ├── SPEC.md                  # this file
│   ├── DECISIONS.md             # running log of deviations and findings
│   ├── PROGRESS.md              # phase checklist Antigravity updates
│   └── screenshots/
├── scripts/
│   ├── seed_demo.py             # bootstrap Flagsmith + 3 overlapping experiments
│   ├── export_sandbox_snapshot.py  # real env doc -> sanitized sandbox fixture
│   └── spike_engine.py          # Phase 1 evaluation spike + benchmark
├── backend/
│   ├── Dockerfile  requirements.txt  pyproject.toml
│   ├── app/
│   │   ├── main.py  config.py  schemas.py  errors.py  security.py
│   │   ├── flagsmith_client.py  snapshots.py
│   │   ├── cohort.py  engine.py  mutator.py  linter.py  analytics.py  export_md.py
│   │   └── fixtures/sandbox_environment.json
│   └── tests/
├── frontend/
│   ├── Dockerfile  package.json  vite.config.ts  tailwind.config.ts
│   └── src/
│       ├── App.tsx  api/client.ts  api/types.gen.ts  state/
│       └── components/ ConnectionBar  PreflightPanel  SankeyFlow
│                        OverlapHeatmap  UserDrawer  WhatIfLab  WakeBanner  EmptyState
└── render.yaml  vercel.json
```

---

## 6. Data model (Pydantic, no database)

- `EnvironmentSnapshot`: `snapshot_id` (hash of document), `source` (`live`|`sandbox`), `fetched_at`, `environment_name`, `features[]`, `segments[]`, `multivariate_flags[]`, raw document (server-side only, never returned in full).
- `CohortSpec`: `size` (100–25000, default 10000), `seed` (int), `profile` (`default`|`enterprise_heavy`|`mobile_heavy`). Optional: CSV-derived cohort (stretch).
- `SimUser`: `identifier` (stable, e.g. `user_<seed>_<i>`), traits: `country`, `plan`, `device`, `app_version` (semver string), `account_age_days`.
- `EvalRow` (per user per flag): `enabled`, `variant_key` (`control` or variation key), `value`, `reason` (if the engine exposes it), `matched_segment` (override segment if any).
- `SankeyData` per flag: nodes + links for Cohort → Segment → Variant, plus `target_weights`, `observed_weights`, `deviation_pct`, `anomalies[]`.
- `OverlapMatrix`: `flags[]`, `cells[a][b]` = `{pct, count, risk, sample_users[5]}`, `threshold`.
- `DraftChange`: per flag `{enabled?, variation_weights?{key: pct}, segment_overrides?{segment_id: enabled|disabled}}`.
- `DiffResult`: `impacted_users`, `impacted_pct`, `severity`, `migrations[{from,to,count}]`, `segment_breakdown[]`, `overlap_before`, `overlap_after`, `timing_ms`.
- `LintFinding`: `code`, `severity` (`error`|`warn`|`info`), `flag`, `message`, `fix_hint`.

---

## 7. API contract (v1)

All responses are JSON. Errors use `{ "error": {"code": str, "message": str, "hint": str|null} }`. Never include keys, raw documents or stack traces.

| Method | Path | Body (summary) | Returns (summary) |
|---|---|---|---|
| GET | `/health` | none | `status`, `version`, `engine_version`, `default_mode`, `live_available` |
| POST | `/sync` | `{mode: "live"|"sandbox"}` | `snapshot_id`, `source`, `fetched_at`, `environment_name`, `features[]`, `segments[]`, `multivariate_flags[]`, `lint[]` |
| POST | `/simulate` | `{snapshot_id, cohort: CohortSpec, overlap_threshold?: 15}` | `timing_ms`, `cohort_summary`, `sankey{flag: SankeyData}`, `overlap: OverlapMatrix`, `lint[]` (simulation-aware findings included) |
| POST | `/diff` | `{snapshot_id, cohort, draft: {flag: DraftChange}}` | `DiffResult` |
| POST | `/export-md` | same as `/diff` | `{markdown: str}` (deterministic, recomputed server-side) |

Cache miss: respond `409 {error.code:"snapshot_expired"}` plus a fresh `snapshot_id` in `error.details`, or transparently re-sync. Pick one in Phase 3 and document it.

---

## 8. Core rules and definitions

- **Exposed to a variant** = a user whose evaluated multivariate flag resolves to a variation option (not control, not flag disabled). Verify how control and variation values map in the real environment document.
- **Overlap exposure (A,B)** = share and count of users exposed to non-control variants in both A and B. Cells above the threshold (default 15%) are highlighted with a "Collision risk" callout. Always explain: overlap is interaction risk, not necessarily wrong.
- **Sankey segment attribution** = the segment that *determined* the flag value (segment override) if the engine reports it; otherwise "No segment (split)". A user in several segments is attributed to the winning one. Document the rule on the chart.
- **Split deviation** = observed share minus target weight; highlight above 2 percentage points; if no override explains it, say sample noise.
- **Blast radius** = users whose `(enabled, variant_key)` differs between baseline and draft for any selected flag. Severity: Low < 10%, Moderate 10–30%, High > 30%.
- **Determinism:** the same `seed` and size always give the same users. Baseline and draft use the identical cohort, so a diff reflects only the config change. Percentage allocation is hash-based, so a weight change should move only the boundary users (a good demo point; test it).
- **Honesty copy:** the UI, README and video say "synthetic population", show the measured evaluation time, and never claim production parity beyond what the parity test proves.

---

## 9. Security and robustness requirements

- Server-side Flagsmith key only in backend env. Never in frontend code, logs, error bodies, screenshots or git history.
- No endpoint accepts a URL or host from the client. `FLAGSMITH_API_URL` is server config only.
- CORS limited to `ALLOWED_ORIGINS` (explicit origins, no `*` in production).
- Request limits: cohort size cap (`MAX_COHORT_SIZE=25000`), body size cap, request timeout, per-IP rate limit, `/sync` live fetch throttled and cached.
- Outbound Flagsmith call: fixed host, HTTPS enforced when not `localhost`, timeouts, limited retries, response size cap.
- Pydantic validation on every input; clamp or reject, never trust.
- Docker: non-root user, pinned base images, healthchecks, no secrets baked into images.
- Hardcoded Flagsmith playground secrets must be overridden before exposing any instance publicly.
- Secret scanning: gitleaks pre-commit and in CI; audit full git history before submitting.
- Dependencies pinned; no unused packages.

---

## 10. Missing requirements, technical challenges, edge cases

**Gaps in the original brief (now required):**
1. A way to pin and verify the flag-engine API (Phase 1 spike).
2. Seed data designed so experiments overlap *through segment targeting*, otherwise the heatmap only shows multiplication.
3. A sandbox fixture generated from a real seeded Flagsmith instance (authentic), sanitized of keys.
4. Cache/snapshot strategy for a stateless backend.
5. Contract types shared between backend and frontend.
6. Error and empty states (no multivariate flags, one flag only, Flagsmith unreachable, cold start).
7. Parity check: sample users evaluated by the simulator vs the Flagsmith SDK/API must agree.
8. A `docs/DECISIONS.md` log so the README can honestly list limitations.

**Technical challenges:**
- Engine API drift between versions (see decision #1).
- Mapping an environment document to the engine's expected input.
- Extracting variant identity and the deciding segment from the evaluation result.
- Segment operators the engine supports (equality, `IN`, regex, semver, modulo, percentage-split conditions); traits need correct types (semver strings, numbers).
- Identity overrides present in the environment document.
- Sankey readability with many nodes (custom SVG layout).
- Render free-tier cold start (30–60 s): wake banner, `/health` polling.
- Windows + Docker Desktop: line endings in shell scripts, port conflicts (8000, 8005, 3000), memory.

**Edge cases to handle and test:**
empty environment; no multivariate flags; exactly one multivariate flag (1×1 heatmap); disabled flags; flags with zero variations; variation weights sum > 100; variation missing key; a segment override covering ~100% of users; zero-size segment; cohort size at min/max/over max; same seed twice; unknown `snapshot_id`; expired snapshot; Flagsmith 401/403/404/timeout/invalid JSON; document with unknown fields; division by zero in percentages; draft that changes nothing (0% blast radius); draft referencing a removed flag; very long flag names in charts; mobile-width layout.

---

## 11. Seed scenario (used by the demo, the tests and the sandbox)

Segments: `enterprise_users` (plan = enterprise), `mobile_ios` (device = ios), `india_tier1` (country in a fixed list of Indian metro codes or a city trait; choose a simple trait rule), `beta_testers` (a trait flag).

Three multivariate experiments, designed to overlap on purpose:
1. `checkout_flow` — control + `variant_a` + `variant_b`; **a segment override on `enterprise_users` forces `variant_a`** (the "override swallows the split" story).
2. `pricing_layout` — control + `variant_a` + `variant_b`; override for `india_tier1` pushes `variant_b`; **different exposure rates from checkout so the overlap is not a plain product**.
3. `onboarding_tour` — control + `variant_a`; targeted override on `mobile_ios`.

Make the user population correlated (e.g. enterprise users skew to iOS and tier-1 cities) so `checkout_flow` × `pricing_layout` overlap is clearly above the independence baseline. The demo moment: heatmap cell glows, drawer shows concrete colliding users, What-If lab removes the override and shows the drop.

Tune the numbers to the real engine output; the demo target is a visible overlap in the 30–45% range for one pair and low overlap for another.
