# Flagsmith Dry-Run Lab — Agent Guide

## (a) Project Summary
Flagsmith previews a flag for one identity at a time; Dry-Run Lab simulates flag or segment changes across a synthetic population of 1k–25k users before shipping.
The backend fetches Flagsmith's Environment Document (or loads a bundled offline sandbox snapshot) and evaluates every user locally using Flagsmith's own flag engine with zero writes to Flagsmith.
It computes a Population Flow Sankey (Cohort -> Segment -> Variant), an Overlap Exposure heatmap across concurrent multivariate flags, and a What-If diff lab with Markdown PR export.
A Preflight Linter flags risky flag configurations before launch using verified Flagsmith semantics.
Built for the Toggle Wars hackathon (Track 3, solo entry, deadline Nov 29, 2026, 8:00 PM IST).

## (b) Scope
- **Track 3 only (Build on Open Source Flagsmith).**
- **Never** add Track 1 features (live A/B tests, warehouse analytics, credible intervals), Track 2 features (agents operating Flagsmith), or Track 4 features (Agent Skills / CLI skills).
- **Never** duplicate existing Flagsmith features (Slack/Datadog/Grafana integrations, native stale-flag detection, Edge Proxy).
- Keep the simulator strictly read-only against Flagsmith (a single `GET /api/v1/environment-document/`); all What-If edits occur in memory on a deep copy.

## (c) Stack and Ports
- **Flagsmith OSS + Postgres (`flagsmith`)**: port `8000` (local Docker Compose only; server-side key kept in backend env).
- **Backend (`simulator-api`)**: Python 3.12, FastAPI, Uvicorn, Pydantic v2, httpx, `flagsmith-flag-engine` — port `8005`.
- **Frontend (`simulator-ui`)**: React 18, Vite, TypeScript (`strict`), Tailwind CSS, custom SVG/HTML visualizations (no chart library), `openapi-typescript` — port `3000`.
- **Packaging & CI**: Docker, Docker Compose, GitHub Actions, gitleaks.

## (d) Working Protocol
1. Always read `AGENTS.md`, `docs/SPEC.md`, `docs/PROGRESS.md`, and `docs/DECISIONS.md` first before making changes.
2. Inspect existing code and files before editing; extend existing modules rather than rewriting working code.
3. Never rename or move working files without logging the change in `docs/DECISIONS.md`.
4. Never change the v1 API contract in `docs/SPEC.md` section 7 without logging the change in `docs/DECISIONS.md`.
5. Run lint and tests after changes (see `/verify` in `.agents/workflows/verify.md`) and fix every failure you cause.
6. Update `docs/PROGRESS.md` at the end of each phase.

## (e) Security Rules Summary (SPEC §9)
- Keep `FLAGSMITH_SERVER_KEY` in backend environment variables only; never expose it in frontend code, logs, error responses, screenshots, or git history.
- Never accept a Flagsmith URL or host from the client (`FLAGSMITH_API_URL` is server config only; no SSRF).
- Restrict CORS to explicit `ALLOWED_ORIGINS` (no `*` in production).
- Enforce request limits: `MAX_COHORT_SIZE=25000`, request body size cap, request timeout, per-IP rate limiting, and `/sync` live-fetch throttling/caching.
- Enforce outbound Flagsmith protections: fixed host, HTTPS when not `localhost`, timeouts, bounded retries, and response size cap.
- Validate all inputs with Pydantic (clamp or reject); never return stack traces or raw environment documents in errors.
- Harden Docker: non-root user, pinned base images, healthchecks, no secrets baked into images, override playground secrets before public exposure.
- Pin all dependencies (no unused packages) and run gitleaks secret scanning pre-commit and in CI.

## (f) Honesty Rules
- Always refer to simulated users as a **synthetic population** (never claim they are real users).
- Quote **only measured numbers** (timings, counts, parity results) observed directly from runs in this repo.
- Make **no unverified claims** about production parity, evaluation speed, or free-tier longevity (say "runs on free tiers; sandbox needs no Flagsmith").

## (g) Definition of Done (Per Phase)
- All relevant tests green (`pytest`, `vitest`, smoke checks where present).
- Lint and typechecks clean (`ruff`, ESLint, `tsc --noEmit`).
- No secrets committed or leaked (gitleaks clean, `.env.example` placeholders only).
- `docs/PROGRESS.md` updated (and `docs/DECISIONS.md` updated if any deviation/decision occurred).
