# Deployment Guide — Flagsmith Dry-Run Lab

> **Hosting note:** Flagsmith Dry-Run Lab runs on free tiers; sandbox mode needs no Flagsmith instance. Live Flagsmith integration is optional, strictly read-only (`GET /api/v1/environment-document/`), and never required for the hosted demo link to work.

---

## Architecture Overview

```
Vercel / Netlify (React + Vite + Plotly static bundle)
  │  VITE_API_BASE_URL=https://<your-render-service>.onrender.com
  ▼
Render Web Service (Docker: backend/Dockerfile, DEFAULT_MODE=sandbox)
  │  [optional] GET /api/v1/environment-document/ (server-side X-Environment-Key)
  ▼
[Optional] Self-Hosted Flagsmith OSS + Postgres (Railway or Render)
```

**Security guarantees for the hosted deployment:**
- `DEFAULT_MODE=sandbox` is the default on Render, so all views work immediately from the bundled `backend/app/fixtures/sandbox_environment.json` snapshot.
- `FLAGSMITH_SERVER_KEY` and `FLAGSMITH_API_URL` live **only** in Render environment variables—never in Vercel/Netlify env vars, frontend bundles, browser `Network` responses, or git history.
- No endpoint accepts a Flagsmith URL, host, or key from the browser.

---

## (a) Deploy the Backend on Render (Docker Web Service)

1. Push your repository to GitHub (make sure `.env` is **not** committed; only `.env.example` belongs in git).
2. Log in to the [Render Dashboard](https://dashboard.render.com/).
3. Click **New +** → **Blueprint** (recommended, uses [`render.yaml`](../render.yaml)):
   - Connect your GitHub repository and branch (`main`).
   - Review the service **`flagsmith-dry-run-lab-api`** (`runtime: docker`, `plan: free`, `dockerfilePath: ./backend/Dockerfile`, `dockerContext: ./backend`, `healthCheckPath: /health`).
   - When prompted for `sync: false` environment variables:
     - **`FLAGSMITH_API_URL`**: leave blank for Sandbox-only mode (or enter your hosted Flagsmith HTTPS URL later in Step (d)).
     - **`FLAGSMITH_SERVER_KEY`**: leave blank or keep `replace-me` for Sandbox-only mode (`live_available` will safely report `false`).
   - Click **Apply** to start the first build.
   - *(Alternative manual setup if not using Blueprints)*: **New +** → **Web Service** → select your repo → **Language: Docker** → **Dockerfile Path: `./backend/Dockerfile`**, **Docker Context: `./backend`**, **Instance Type: Free**, **Health Check Path: `/health`**, and add the environment variables from `render.yaml` manually.
4. Wait for the deploy status to reach **Live** and copy your Render service URL (e.g., `https://flagsmith-dry-run-lab-api.onrender.com`, without a trailing slash).
5. Verify `/health` responds:
   ```bash
   curl -s https://<your-render-service>.onrender.com/health
   ```
   Expected JSON includes `"status": "ok"`, `"default_mode": "sandbox"`, and `"live_available": false` (until Step (d) is configured).

---

## (b) Deploy the Frontend on Vercel or Netlify

Choose **either** Vercel (primary, [`vercel.json`](../vercel.json)) **or** Netlify (alternative, [`netlify.toml`](../netlify.toml)).

### Option 1: Vercel (using `vercel.json`)

1. Open the [Vercel Dashboard](https://vercel.com/dashboard) → **Add New...** → **Project**.
2. Import your GitHub repository.
3. Under **Configure Project**:
   - **Root Directory**: leave as repository root (`.`) so Vercel uses [`vercel.json`](../vercel.json) (which installs/builds inside `frontend/` and outputs `frontend/dist`, with SPA rewrites and strict security headers).
   - **Framework Preset**: `Vite` (auto-detected from `vercel.json`).
4. Expand **Environment Variables** and add **only**:
   - **Name**: `VITE_API_BASE_URL`
   - **Value**: `https://<your-render-service>.onrender.com` (exact Render URL, **no trailing slash**)
   - **Environments**: Production, Preview, Development.
   - **Do NOT** add `FLAGSMITH_SERVER_KEY` or any secret to Vercel.
5. Click **Deploy** and copy your production Vercel URL (e.g., `https://flagsmith-dry-run-lab.vercel.app`).

### Option 2: Netlify (using `netlify.toml`)

1. Open the [Netlify Dashboard](https://app.netlify.com/) → **Add new site** → **Import an existing project** → connect your GitHub repository.
2. Under **Site configuration**:
   - **Base directory**: leave blank (root [`netlify.toml`](../netlify.toml) sets `base = "frontend"`, `command = "npm run build"`, `publish = "dist"`).
3. Under **Environment variables** → **Add a variable**:
   - **Key**: `VITE_API_BASE_URL`
   - **Value**: `https://<your-render-service>.onrender.com` (no trailing slash).
   - **Do NOT** add `FLAGSMITH_SERVER_KEY` or any secret to Netlify.
4. Click **Deploy site** and copy your Netlify URL (e.g., `https://flagsmith-dry-run-lab.netlify.app`).

### Confirm the Production Build Contains No Secrets

Run locally before or after deploying to confirm `frontend/dist/` has no leaked server keys:

```bash
npm --prefix frontend run build
gitleaks detect --config .gitleaks.toml --no-git
```

---

## (c) Set `ALLOWED_ORIGINS` on Render and Redeploy

1. Return to the **Render Dashboard** → select **`flagsmith-dry-run-lab-api`** → **Environment**.
2. Edit **`ALLOWED_ORIGINS`** and replace the placeholder (`https://REPLACE_WITH_YOUR_UI_ORIGIN.vercel.app`) with your **exact** UI origin from Step (b), e.g.:
   - `https://flagsmith-dry-run-lab.vercel.app` (or your Netlify origin).
   - If you also want a custom domain or local preview to call the hosted API, separate origins with commas and no spaces (e.g., `https://flagsmith-dry-run-lab.vercel.app,http://localhost:3000`).
   - **Never** include a trailing slash (`/`) and **never** use `*` (the backend rejects `*` at startup).
3. Click **Save Changes**. If Render does not auto-redeploy, click **Manual Deploy** → **Deploy latest commit**.
4. Wait until the deploy shows **Live** and `/health` is green.

---

## (d) Optional: Hosted Flagsmith OSS on Railway or Render

> Skip this section if you only want Sandbox mode. Sandbox mode already includes the seeded 4-flag, 4-segment Flagsmith Environment Document and never expires.

If you want **Live** mode on the hosted link, deploy Flagsmith OSS (`docker.flagsmith.com/flagsmith/flagsmith:2.295.2`) alongside Postgres (`postgres:15.5-alpine` or managed Postgres).

### Required Architecture (Railway or Render)

1. **PostgreSQL database**: Postgres 15 (`postgres:15.5-alpine` or managed Postgres plugin).
2. **Database migration job/command**: run `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` with command `migrate` against `DATABASE_URL`.
3. **Flagsmith web service**: run `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` with command `serve` on port `8000` (health check `GET /api/v1/version/`).
4. **Flagsmith task processor worker**: run `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` with command `run-task-processor` using the same env vars and `DATABASE_URL`.

### Required Environment Variables for Hosted Flagsmith

| Variable | Value / Guidance |
|---|---|
| `DATABASE_URL` | Managed Postgres URI (`postgresql://user:pass@host:5432/db`) |
| `USE_POSTGRES_FOR_ANALYTICS` | `true` |
| `ENVIRONMENT` | `production` |
| `DJANGO_ALLOWED_HOSTS` | Exact public Flagsmith hostname (e.g., `flagsmith-oss.up.railway.app`) |
| `FLAGSMITH_DOMAIN` | Same exact public Flagsmith hostname |
| `DJANGO_SECRET_KEY` | Newly generated 50+ char random secret |
| `WAREHOUSE_CREDENTIALS_SECRET` | Separate newly generated 50+ char random secret |
| `TASK_RUN_METHOD` | `TASK_PROCESSOR` |
| `EXPERIMENTATION_ENABLED` | `true` |

### REQUIRED: Playground Secrets & Credentials to Override Before Public Exposure

The local `docker-compose.yml` and `docker-compose.flagsmith.yml` files use intentional playground defaults for localhost development. **Before exposing any Flagsmith instance publicly, you MUST override all of the following:**

| Default Playground Setting | Where It Appears Locally | Required Action Before Public Exposure |
|---|---|---|
| `DJANGO_SECRET_KEY=local-dev-only-change-before-public-exposure` | `docker-compose.yml` | Replace with a freshly generated cryptographically random 50+ character string (`python -c "import secrets; print(secrets.token_urlsafe(48))"`). |
| `WAREHOUSE_CREDENTIALS_SECRET=local-dev-only-change-before-public-exposure` | `docker-compose.yml` | Replace with a separate freshly generated random secret. |
| `POSTGRES_PASSWORD=flagsmith-local-dev` / `DATABASE_URL` | `docker-compose.yml` | Use managed Postgres or generate a strong random DB password; never reuse `flagsmith-local-dev`. |
| `SEED_ADMIN_EMAIL=admin@dryrun.local` & `SEED_ADMIN_PASSWORD=flagsmith-local-dev-pass` | `.env.example`, `docker-compose.yml`, `seed_demo.py` | Override both with your own admin email and a strong password before running `scripts/seed_demo.py`. |
| `DJANGO_ALLOWED_HOSTS='*'` | `docker-compose.yml` | Restrict to your exact Flagsmith public hostname (e.g., `flagsmith-oss.up.railway.app`), never `'*'`. |
| `FLAGSMITH_DOMAIN=localhost:8000` | `docker-compose.yml` | Set to your exact Flagsmith public hostname (no scheme). |

### Seed Hosted Flagsmith and Wire the Server Key to Render

Run [`scripts/seed_demo.py`](../scripts/seed_demo.py) once from your local machine against your newly deployed Flagsmith HTTPS URL (writing the server key to a temporary file outside the repository):

```powershell
# PowerShell (replace placeholders locally; never commit or paste secrets into chat)
$env:FLAGSMITH_URL = "https://<your-flagsmith-host>"
$env:SEED_ADMIN_EMAIL = "<your-admin-email>"
$env:SEED_ADMIN_PASSWORD = "<your-strong-admin-password>"
$env:KEY_OUTPUT_FILE = "$env:TEMP\flagsmith_hosted_server_key.txt"

.\backend\.venv\Scripts\python.exe scripts\seed_demo.py
```

Then:
1. Open `$env:TEMP\flagsmith_hosted_server_key.txt` locally (or log in to the Flagsmith UI → **Environment** → **API Keys** → **Server-side Environment Keys** → copy the **`dry-run-lab-simulator`** key).
2. In the **Render Dashboard** → **`flagsmith-dry-run-lab-api`** → **Environment**:
   - Set **`FLAGSMITH_API_URL`** = `https://<your-flagsmith-host>` (must be `https://`; no trailing slash).
   - Set **`FLAGSMITH_SERVER_KEY`** = the Server-side Environment Key (`ser....`).
   - Keep **`DEFAULT_MODE=sandbox`** so Sandbox remains the instant, resilient default.
3. Delete `$env:TEMP\flagsmith_hosted_server_key.txt` from disk and redeploy Render.

---

## (e) Post-Deployment Verification Checklist

### 1. Automated Verification Script

Run [`scripts/verify_deployment.py`](../scripts/verify_deployment.py) against your live URLs (it waits up to 90s for Render cold starts):

```powershell
.\backend\.venv\Scripts\python.exe scripts\verify_deployment.py `
  --ui-url https://<your-ui-origin> `
  --api-url https://<your-render-service>.onrender.com
```

Confirm all 5 checks report `[PASS]` (`UI reachable`, `API /health`, `CORS headers`, `Sandbox /sync`, `Sandbox /simulate`, `Response secret scan`).

### 2. Incognito Browser Verification Checklist

Open `https://<your-ui-origin>` in a **fresh Incognito / Private browser window** with DevTools open (**Console** and **Network** tabs):

- [ ] **Sandbox auto-sync & all 3 views populated**: On first load, Sandbox `/sync` and `/simulate` run automatically; **Population Flow** (Sankey), **Overlap Exposure** (`3×3` heatmap + `UserDrawer`), and **What-If Lab** (draft editor, blast radius KPI, PR Markdown export) all render cleanly.
- [ ] **Zero CORS errors & zero leaked keys**: DevTools **Console** has zero CORS or CSP errors. Inspect **Network** responses (`/health`, `/sync`, `/simulate`) and the built JS bundle in **Sources**—confirm `FLAGSMITH_SERVER_KEY`, `ser.`, and `X-Environment-Key` never appear anywhere.
- [ ] **WakeBanner on idle cold start**: After Render has been idle for >15 minutes (or on first cold boot), reload the page and wait >3 seconds—confirm the amber **`Cold Start — Waking up simulation engine (~30-60s)...`** banner appears and clears automatically once `/health` returns `200 OK`.
- [ ] **Rate limiting (`429`) friendly UI text**: Rapidly trigger >60 requests within 60 seconds (e.g., repeatedly clicking **Run simulation** or running a small `curl` burst from your IP, then clicking **Run simulation** in the UI) and confirm the backend responds with HTTP `429` (`rate_limit_exceeded`) and the UI displays the friendly `ErrorToast` (`"Too many requests from this IP address."` + `"Hint: Wait a few seconds before retrying."`).
- [ ] **Live mode graceful degradation**:
  - When `FLAGSMITH_SERVER_KEY` is not set on Render: confirm the **Live** button is disabled with the `"Live off (no server key)"` explanation and tooltip.
  - When Live is enabled (`live_available: true`) and Flagsmith is stopped/unreachable: switch to **Live**, click **Sync from Flagsmith**, and confirm the UI shows the friendly **`Could not sync from Live Flagsmith`** empty state with a one-click **`Use Sandbox instead`** recovery button.

---

## (f) Optional Keep-Alive GitHub Action

[`keepalive.yml`](../.github/workflows/keepalive.yml) is **disabled by default** and does nothing unless you explicitly add a GitHub repository variable:
- Go to GitHub repo → **Settings** → **Secrets and variables** → **Actions** → **Variables** → **New repository variable**.
- Name: `RENDER_HEALTH_URL`, Value: `https://<your-render-service>.onrender.com/health`.
- **Limits to keep in mind**: Render free web services spin down after 15 minutes of inactivity and share 750 free instance hours/month per workspace; continuous 24/7 pinging consumes ~720–744 instance hours/month for one service. Remove or unset `RENDER_HEALTH_URL` after judging so you don't consume unnecessary hours or GitHub Actions minutes.

---

## (g) Troubleshooting Table

| Symptom | Likely Cause | Fix |
|---|---|---|
| Browser Console shows `CORS policy: No 'Access-Control-Allow-Origin'` | `ALLOWED_ORIGINS` on Render still has the placeholder, includes a trailing `/`, or doesn't match the exact Vercel/Netlify domain | Set `ALLOWED_ORIGINS` in Render to the exact `https://<host>` origin (no trailing slash, no `*`) and redeploy Render. |
| Browser Console shows `Refused to connect ... Content Security Policy` | `VITE_API_BASE_URL` uses `http://` instead of `https://`, or custom CSP blocks the target | Ensure `VITE_API_BASE_URL` on Vercel/Netlify starts with `https://` and matches your Render URL, then trigger a frontend rebuild. |
| UI keeps pointing to `http://localhost:8005` in production | `VITE_API_BASE_URL` was not set before the Vite build ran | Add `VITE_API_BASE_URL=https://<your-render-service>.onrender.com` in Vercel/Netlify and trigger a new build (Vite bakes `VITE_*` vars at build time). |
| First page load spins for 30–60s then recovers | Render free-tier cold start | Expected behavior; `WakeBanner` appears after 3s and polls `/health` automatically up to ~90s. |
| `Live` button stays disabled after setting `FLAGSMITH_SERVER_KEY` | Placeholder value (`replace-me`) left in env, whitespace, or Render not redeployed | Verify `FLAGSMITH_SERVER_KEY` is the real Server-side Environment Key (`ser....`), save, and redeploy Render; check `/health` reports `"live_available": true`. |
| Live sync fails with `flagsmith_https_required` | `FLAGSMITH_API_URL` on Render uses `http://` for a non-localhost host | Update `FLAGSMITH_API_URL` on Render to `https://...`. |
| Live sync fails with `flagsmith_unauthorized` / `403` | Client-side SDK key used instead of a Server-side Environment Key | In Flagsmith → **Environment** → **API Keys**, create/copy a **Server-side Environment Key** (not Client-side). |

