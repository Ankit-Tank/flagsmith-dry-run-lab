<div align="center">

<img src="docs/assets/banner.svg" alt="Flagsmith Dry-Run Lab: see the blast radius of a flag change before you ship it" width="100%"/>

<br/>

[![CI](https://github.com/Ankit-Tank/flagsmith-dry-run-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Ankit-Tank/flagsmith-dry-run-lab/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Track 3](https://img.shields.io/badge/Toggle%20Wars-Track%203%20·%20Open%20Source%20Flagsmith-BAF91A?labelColor=101312)
![License: MIT](https://img.shields.io/badge/License-MIT-876DFF)

### [▶ Live demo](https://flagsmith-dry-run-lab-livid.vercel.app/) &nbsp;·&nbsp; [🎬 Demo video](#-demo-video) &nbsp;·&nbsp; [📖 Docs](docs/) &nbsp;·&nbsp; [🚀 Quickstart](#-quickstart)

</div>

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## ✨ In one minute

Flagsmith can preview a flag for **one identity at a time**. **Dry-Run Lab simulates what a flag or segment change does to a whole synthetic population of 1k–25k users, before you ship it**, and never writes anything to Flagsmith.

Think of it as a **flight simulator for feature-flag changes**.

| 🎯 Split skew | 🔀 Experiment overlap | 💥 Blast radius |
|---|---|---|
| Is a segment override quietly swallowing my A/B split? | Which running experiments hit the *same* users? | If I change a weight or disable an override, who flips variant? |

> **Honest hosting note:** Dry-Run Lab runs on free tiers; sandbox needs no Flagsmith. The hosted link opens in **Sandbox** mode, and the first load can take up to a minute while the free backend wakes up (you will see a "Cold Start" card).

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## 🖼️ See it in action

<table>
<tr>
<td width="50%"><img src="docs/screenshots/01-population-flow.png" alt="Population Flow: custom SVG Sankey from cohort to segment to variant"/><br/><sub><b>Population Flow</b>: cohort → deciding segment → variant, with anomalies glowing amber</sub></td>
<td width="50%"><img src="docs/screenshots/02-overlap-heatmap-drawer.png" alt="Overlap Exposure constellation map"/><br/><sub><b>Overlap Exposure</b>: a constellation map of experiment collisions, click any link to inspect users</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/03-whatif-diff-lab.png" alt="What-If Lab draft editor"/><br/><sub><b>What-If Lab</b>: edit weights and overrides in memory, then simulate</sub></td>
<td width="50%"><img src="docs/screenshots/04-pr-export-modal.png" alt="Blast radius gauge, variant migrations and PR export"/><br/><sub><b>Blast radius gauge, migrations and one-click PR report</b></sub></td>
</tr>
</table>

### 🎬 Demo video

`[ADD VIDEO LINK HERE]` &nbsp;·&nbsp; script: [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md)

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## 🧩 Features

| | Feature | What you get |
|---|---|---|
| 🌊 | **Population Flow** | Animated Sankey of `Cohort → Matched segment → Variant` for every multivariate flag, plus a Target vs Observed table that flags deviations over `2.0 pp` and tells override shifts from sampling noise |
| 🛰️ | **Overlap Exposure** | A symmetric overlap map with a `1–60%` risk threshold slider (default `15%`), collision-risk cards, and a drawer of 5 deterministic sample users |
| 🧪 | **What-If Lab** | In-memory draft editor: toggle a flag, drag variation weights (control takes the remainder), disable segment overrides |
| 💥 | **Blast Radius** | Users impacted with severity (`Low <10%`, `Moderate 10–30%`, `High >30%`), variant migrations, per-segment shock, overlap before vs after |
| 📝 | **PR Markdown export** | A deterministic report you can copy or download straight into a GitHub pull request |
| 🛡️ | **Preflight Linter** | 4 static checks plus 2 simulation-aware checks, each with a suggested fix |
| 📂 | **CSV cohort upload** | Bring your own users (UTF-8, up to 2 MB / 25,000 rows) instead of the generated population. Try [`samples/demo_cohort_2000_users.csv`](samples/demo_cohort_2000_users.csv) |
| 🔌 | **Live + Sandbox** | Live reads your Flagsmith; Sandbox uses a bundled environment so everything works with no account |
| 🎨 | **Polished UI** | Intro animation, floating tab dock, responsive layouts, keyboard support, reduced-motion support, accessibility tests |

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## ⚡ Try it in 60 seconds

Open the **[live demo](https://flagsmith-dry-run-lab-livid.vercel.app/)** (Sandbox mode, `10k` synthetic users, seed `42`, profile `Default`):

1. **Population Flow:** pick `checkout_flow`. The `enterprise_users` override sends `1,501` users straight to `variant_a`, a `+11.8 pp` deviation from the 25% target. The Preflight Linter flags it.
2. **Overlap Exposure:** `checkout_flow × pricing_layout` lights up at `29.4%` (`2,937` users). Drag the threshold to `28%`, click the link, and inspect sample colliding users.
3. **What-If Lab:** click **Try the demo** (checkout split to `80 / 10 / 10`, enterprise override off), then **Simulate Blast Radius**: `4,773` users (`47.7%`, **High**), and the overlap drops from `29.4%` to `9.6%`. Click **Export PR report**.

*(Numbers above were measured in Sandbox mode with seed `42`. With Live Flagsmith they can differ slightly, because Flagsmith's own assignment depends on its feature identifiers.)*

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## 🔧 How it works

```text
 Flagsmith (flags · segments · weights · overrides)
        │  one read-only  GET /api/v1/environment-document/   (server-side key)
        ▼
 FastAPI backend ── snapshot kept in memory (TTL 15 min)
        │  1. build a seeded synthetic population (or your CSV)
        │  2. evaluate every user with Flagsmith's own flag engine, locally
        │  3. compute Sankey · overlap matrix · what-if diff · lint findings
        ▼
 React frontend ── Population Flow · Overlap Exposure · What-If Lab
        ▼
 PR-ready Markdown report
```

**Flagsmith is the engine, not decoration.** The backend maps the environment document with `flagsmith.mappers` and evaluates each user with `flag_engine.engine.get_evaluation_result` (`flagsmith==6.6.0`, `flagsmith-flag-engine==11.1.2`). There is no custom evaluator or re-implemented hashing. **Delete Flagsmith and nothing works.**

### Flagsmith parts used

`Feature flags` · `Multivariate flags (A/B/n)` · `Segments & overrides` · `Remote config values` · `Environment document API` · `Self-hosted Flagsmith OSS (Docker)` · `Flagsmith Cloud`

### Tech stack

| Layer | Technology |
|---|---|
| Backend | Python 3.12, FastAPI, Pydantic v2, httpx |
| Flag logic | `flagsmith` 6.6.0, `flagsmith-flag-engine` 11.1.2 |
| Frontend | React 18, Vite, TypeScript (strict), Tailwind CSS |
| Visuals | Custom SVG/HTML components (no chart library) |
| Quality | pytest, ruff, vitest, Testing Library, axe-core, ESLint, gitleaks |
| Packaging | Docker Compose, Render, Vercel/Netlify, GitHub Actions |

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## 🚀 Quickstart

### Option A: hosted (zero setup)

Open the **[live demo](https://flagsmith-dry-run-lab-livid.vercel.app/)**.

### Option B: one command with Docker (includes self-hosted Flagsmith)

```bash
git clone https://github.com/Ankit-Tank/flagsmith-dry-run-lab.git
cd flagsmith-dry-run-lab
cp .env.example .env
docker compose up --build
```

On Windows PowerShell: `Copy-Item .env.example .env` then `.\scripts\lab.ps1 up`.

| Service | URL | Notes |
|---|---|---|
| **Dry-Run Lab UI** | http://localhost:3000 | React + Vite + custom SVG UI served by Nginx |
| **Simulator API** | http://localhost:8005/docs | FastAPI OpenAPI docs and `/health` |
| **Flagsmith OSS** | http://localhost:8000 | Seeded local admin from `.env` (`admin@dryrun.local`, playground password only) |

Compose starts `postgres → migrate-db → flagsmith → seed → simulator-api → simulator-ui`. The `seed` step creates 4 segments and 4 flags (3 deliberately overlapping multivariate experiments) and writes a server-side key to a shared volume. Check the stack with `python scripts/smoke_test.py`.

### Option C: run backend and frontend yourself

```bash
# terminal 1: backend
cd backend
python -m venv .venv && .venv/Scripts/activate      # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8005

# terminal 2: frontend
cd frontend
npm install
npm run dev                                          # http://127.0.0.1:3000
```

### Use it with your own Flagsmith (Live mode)

1. In Flagsmith open your **Environment → SDK Keys** and create a **Server-side Environment Key** (`ser.…`, not a client-side ID).
2. Create `backend/.env` (the backend reads `.env` from the folder you start it in):

```ini
FLAGSMITH_API_URL=https://edge.api.flagsmith.com   # or your self-hosted https URL
FLAGSMITH_SERVER_KEY=ser.your-key-here
DEFAULT_MODE=live
ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

3. Restart the backend, switch to **Live**, and click **Sync from Flagsmith**.

> The browser never sees the key, and the hosted UI deliberately cannot accept a custom Flagsmith URL (that would be an SSRF risk and would ask users to paste server keys into a third-party app).

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## ☁️ Deploy your own

Full guide: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). The short version:

1. **Backend on Render.** *New → Blueprint*, pick this repo (`render.yaml` fills everything in, `DEFAULT_MODE=sandbox`). Copy the Render URL.
2. **Frontend on Vercel (or Netlify).** Import the repo and add **one** variable: `VITE_API_BASE_URL` = your Render URL (no trailing slash). Deploy, then copy the Vercel URL.
3. **Close the loop.** On Render set `ALLOWED_ORIGINS` to your exact Vercel URL (no trailing slash, never `*`) and redeploy.
4. *Optional Live on the hosted site:* add `FLAGSMITH_API_URL` and `FLAGSMITH_SERVER_KEY` **on Render only**, never on Vercel.
5. Verify with `python scripts/verify_deployment.py --ui-url <vercel-url> --api-url <render-url>`.

<details>
<summary><b>⚙️ Key configuration variables</b> (full list in <a href="backend/app/config.py"><code>config.py</code></a> and <a href=".env.example"><code>.env.example</code></a>)</summary>

| Variable | Default | Purpose |
|---|---|---|
| `DEFAULT_MODE` | `sandbox` | Sync mode the app opens in (`sandbox` or `live`) |
| `FLAGSMITH_API_URL` | `http://localhost:8000` | Flagsmith base URL (must be `https://` unless local) |
| `FLAGSMITH_SERVER_KEY` | none | Server-side key, backend only, redacted from logs |
| `ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Exact CORS origins (`*` is rejected) |
| `MAX_COHORT_SIZE` | `25000` | Max synthetic or CSV users per run |
| `MAX_CONCURRENT_SIMULATIONS` | `2` | Parallel simulations (`1` on small hosts) |
| `TRUSTED_PROXY_HOPS` | `0` | Set `1` behind Render or similar proxies |
| `SNAPSHOT_TTL_SECONDS` | `900` | In-memory snapshot lifetime |
| `RATE_LIMIT_PER_MINUTE` | `60` | Per-IP request limit |
| `VITE_API_BASE_URL` | `http://localhost:8005` | Frontend build-time API address |

</details>

<details>
<summary><b>🌐 API reference</b></summary>

All endpoints return JSON. Errors use `{ "error": { "code", "message", "hint", "details"? } }` with no keys, raw documents or stack traces. Expired snapshots return `409 snapshot_expired` with `details.fresh_snapshot_id`.

| Method | Path | Body (summary) | Returns (summary) |
|---|---|---|---|
| `GET` | `/health` | none | `status`, `version`, `engine_version`, `default_mode`, `live_available` |
| `POST` | `/sync` | `{ mode?: "live" \| "sandbox" }` | `snapshot_id`, `source`, `environment_name`, `features[]`, `segments[]`, `multivariate_flags[]`, `lint[]` |
| `POST` | `/cohort/csv` | raw `text/csv` (max 2 MB, 25,000 rows, needs `identifier`) | `cohort_id`, `size`, `columns[]`, `inferred_types{}`, `preview_rows[5]` |
| `POST` | `/simulate` | `{ snapshot_id, cohort?, overlap_threshold? }` | `timing_ms`, `cohort_summary`, `sankey{flag}`, `overlap`, `lint[]` |
| `POST` | `/diff` | `{ snapshot_id, cohort?, draft?, overlap_threshold? }` | `impacted_users`, `severity`, `migrations[]`, `segment_breakdown[]`, `overlap_before/after` |
| `POST` | `/export-md` | same as `/diff` | `{ markdown }` (deterministic) |

</details>

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## 🔒 Security by design

- **Read-only toward Flagsmith:** a single `GET /api/v1/environment-document/`. No write call exists anywhere in the code.
- **Key stays server-side:** stored as a secret, redacted from logs, never in frontend bundles or error payloads.
- **No client-supplied URLs:** no SSRF. HTTPS is required for any non-local Flagsmith host.
- **Bounded everything:** per-IP rate limit, request and upload size caps, CSV formula neutralisation, outbound timeouts and a response size cap.
- **Hardened delivery:** explicit CORS origins, security headers, a strict Content-Security-Policy with no `unsafe-eval`, non-root Docker images, and gitleaks in CI.

## 📊 Measured performance

Recorded on 2026-11-28 with [`scripts/benchmark.py`](scripts/benchmark.py) against the bundled sandbox (4 flags, 4 segments, seed `42`) on a 12-core laptop CPU. Full table and method: [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

| Synthetic users | `POST /simulate` evaluation (median) | `POST /diff` evaluation (median) |
|---:|---:|---:|
| 1,000 | 62.26 ms | 118.65 ms |
| 5,000 | 335.07 ms | 643.00 ms |
| 10,000 | 597.10 ms | 1,248.37 ms |

Results vary by machine and by how busy the host is. Free-tier hosting will be slower than a local laptop.

<details>
<summary><b>🗂️ Project layout</b></summary>

```text
flagsmith-dry-run-lab/
├── backend/
│   ├── app/            main · config · security · flagsmith_client · snapshots · cohort · csv_cohort
│   │                   engine · mutator · linter · analytics · export_md · fixtures/sandbox_environment.json
│   └── tests/          pytest suite + golden PR Markdown test
├── frontend/
│   ├── public/         logo.svg · runtime config
│   └── src/            App · api/ · state/ · utils/ · components/
│                       (ConnectionBar · FlowDiagram · SankeyFlow · OverlapHeatmap · WhatIfLab
│                        ImpactVisuals · PreflightPanel · IntroSplash · LogoMark · WakeBanner …)
├── scripts/            seed_demo · smoke_test · verify_deployment · benchmark · lab.ps1 …
├── samples/            demo_cohort_2000_users.csv
├── docs/               SPEC · ARCHITECTURE · DECISIONS · DEPLOYMENT · DEMO_SCRIPT · BENCHMARKS · assets/ · screenshots/
├── docker-compose.yml  render.yaml  vercel.json  netlify.toml  .env.example
```

</details>

<details>
<summary><b>🩺 Troubleshooting</b></summary>

| Symptom | Likely cause | Fix |
|---|---|---|
| **Live off (no server key)** | Key missing, blank or `replace-me`; backend not restarted | Put the real `ser.` key in `backend/.env` (or Render's Environment page) and restart |
| `flagsmith_unauthorized` / 403 | Client-side ID used, typo, or wrong environment | Create a **Server-side** key in the same environment as your flags |
| `flagsmith_https_required` | Non-local Flagsmith URL uses `http://` | Use `https://…` |
| CORS error in the browser | `ALLOWED_ORIGINS` lacks the exact site address, or has a trailing `/` | Set it to the exact origin, no `*`, then restart |
| Hosted app spins on first load | Free-tier backend is waking (30–60 s) | Wait for the Cold Start card to clear |
| `409 snapshot_expired` | In-memory snapshot expired or backend restarted | The UI re-syncs once automatically |
| Port already in use | Another service holds `8000`, `8005` or `3000` | Change the `*_HOST_PORT` values in `.env` |
| Docker runs out of memory on Windows | Docker Desktop has under ~4 GB RAM | Raise Docker's memory limit and retry |
| Vite cannot resolve `@fontsource/hanken-grotesk` | Old `node_modules` | Run `npm install` in `frontend` |

</details>

<img src="docs/assets/divider.svg" alt="" width="100%"/>

## 📚 Documentation

[`SPEC`](docs/SPEC.md) · [`ARCHITECTURE`](docs/ARCHITECTURE.md) · [`DECISIONS`](docs/DECISIONS.md) · [`DEPLOYMENT`](docs/DEPLOYMENT.md) · [`DEMO_SCRIPT`](docs/DEMO_SCRIPT.md) · [`BENCHMARKS`](docs/BENCHMARKS.md) · [`SUBMISSION`](docs/SUBMISSION.md)

## 🤝 Contributing

Bug reports and pull requests are welcome. Before opening a PR, run the checks in [`.agents/workflows/verify.md`](.agents/workflows/verify.md): backend `ruff` and `pytest`; frontend `npm run lint`, `npm run typecheck`, `npm run test -- --run`, `npm run build`; and `gitleaks`.

## 📄 License

Released under the **MIT License**, see [`LICENSE`](LICENSE).

<div align="center">

<sub>Built solo for the **Toggle Wars** hackathon by WeMakeDevs × Flagsmith · Track 3 (Build on Open Source Flagsmith)<br/>All simulated users are a <b>synthetic population</b>; nothing is ever written to your Flagsmith.</sub>

</div>
