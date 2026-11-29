# Demo Video Storyboard (2m 30s) — Flagsmith Dry-Run Lab

> **Target Track:** Toggle Wars — Track 3 (Build on Open Source Flagsmith)  
> **Demo Parameters:** Mode **`Live`** (local Docker Compose) or **`Sandbox`**, Cohort size **`10,000`**, Seed **`42`**, Profile **`Default`** (`default`)

---

## Pre-Recording Checklist

- [ ] **Hide all secrets:** Close `.env`, terminal tabs containing keys, and browser DevTools Storage/Network tabs unless explicitly inspected with Sandbox mode. Never show `FLAGSMITH_SERVER_KEY` or `/shared/flagsmith_server_key`.
- [ ] **Clean desktop & notifications:** Turn on Do Not Disturb / Focus Assist, hide personal browser bookmarks bar, close unrelated apps/tabs.
- [ ] **Resolution & legibility:** Record at **1920×1080 (1080p)** with browser zoom at `100%` (or `110%` for crisp chart labels).
- [ ] **Audio check:** Record a 5-second voice test; confirm clear mic audio, minimal background noise, and steady pacing.
- [ ] **Light & dark theme check:**
  - Open **Flagsmith OSS** (`http://localhost:8000`) and verify the feature list (`checkout_flow`, `pricing_layout`, `onboarding_tour`, `dark_mode_v2`) is readable in light/standard theme.
  - Open **Dry-Run Lab** (`http://localhost:3000`) and confirm its dark DevTools UI, Sankey flows, and heatmap colors render cleanly without clipping.
  - Have a sample **GitHub PR** draft tab open (light or dark theme) ready to paste the exported Markdown report.
- [ ] **Pre-warm stack:** Run `docker compose up -d --build` and `python scripts/smoke_test.py` beforehand so containers are healthy and no cold-start delay happens mid-take.

---

## Timestamped Storyboard (`0:00 – 2:30`)

### `0:00 – 0:20` · The Problem & Flagsmith Dashboard (3 Overlapping Experiments)

- **Visual / Click Path:**
  1. Start on **Flagsmith OSS** (`http://localhost:8000`) logged into `Dry-Run Lab` → **Production** → **Features**.
  2. Show the three multivariate experiments: `checkout_flow`, `pricing_layout`, and `onboarding_tour` (plus `dark_mode_v2`).
  3. Briefly open **Identities** (or the single-identity preview) to illustrate Flagsmith's per-user preview.
- **On-Screen Text Suggestion:**
  - `Flagsmith previews 1 user at a time.`
  - `What happens when 10,000 users hit 3 experiments at once?`
- **Voiceover Beat:**
  - *"Flagsmith is great at previewing flags for one user at a time—but before shipping changes across three overlapping experiments (`checkout_flow`, `pricing_layout`, `onboarding_tour`), you can't see if an override swallows your split or if two experiments collide on the same users. That's what **Flagsmith Dry-Run Lab** solves—100% read-only."*

---

### `0:20 – 0:55` · Sync & Population Flow (`enterprise_users` Override Swallowing the Split)

- **Visual / Click Path:**
  1. Switch to **Flagsmith Dry-Run Lab** (`http://localhost:3000`).
  2. Confirm **Cohort size** = **`10k`**, **Seed** = **`42`**, **Profile** = **`Default`**.
  3. Click **Sync from Flagsmith** (or note the `LIVE Production` badge), then click **Run simulation**.
  4. Point cursor at the green timing pill in the top bar: **`Evaluated 10,000 users in <X> ms, locally`** (callout the exact measured number shown on screen).
  5. In the **Population Flow** tab (`checkout_flow` selected, **Highlight anomalies** toggled ON), hover over the amber flow from **`enterprise_users`** → **`variant_a`** (`1,501` users) and scroll briefly to the **Target vs Observed Split** table (`variant_a` `+11.8 pp` deviation, `control` `-11.8 pp`) and **Preflight Linter** findings.
- **On-Screen Text Suggestion:**
  - `10,000 synthetic users · Seed 42 · Evaluated locally via flagsmith-flag-engine`
  - `enterprise_users override swallows checkout_flow (+11.8 pp skew)`
- **Voiceover Beat:**
  - *"We sync the Environment Document with a single read-only `GET` and evaluate 10,000 synthetic users locally with Flagsmith's own flag engine in `<measured ms>` milliseconds. Looking at **Population Flow** for `checkout_flow`, the `enterprise_users` override forces 1,501 enterprise users straight into `variant_a`, skewing our 25/25/50 split by `+11.8` percentage points—and the **Preflight Linter** flags the deviation automatically."*

---

### `0:55 – 1:30` · Overlap Exposure (Hot Cell & Sample User Drawer)

- **Visual / Click Path:**
  1. Click the **Overlap Exposure** tab.
  2. Show the `3 × 3` heatmap with **`checkout_flow × pricing_layout`** glowing amber-red at **`29.4% - 2,937 users`**.
  3. Drag the **Risk threshold** slider from **`15%`** to **`28%`** (notice **Collision risk** narrows instantly client-side to `1 pair flagged`: `checkout_flow × pricing_layout`).
  4. Click the **`checkout_flow × pricing_layout`** cell (or click **Inspect 5 users**) to open the **UserDrawer** on the right.
  5. Highlight **`user_42_10`** (`plan: enterprise`, `country: IN-BOM`, `checkout_flow: variant_a`, `pricing_layout: variant_b`). Press **`Escape`** or click **Close**.
- **On-Screen Text Suggestion:**
  - `Overlap Exposure: 29.4% (2,937 users) hit both experiments`
  - `Click any cell → inspect deterministic colliding users`
- **Voiceover Beat:**
  - *"Next, **Overlap Exposure** shows how many users receive non-control variants in two experiments simultaneously. At a `28%` risk threshold, `checkout_flow × pricing_layout` lights up at `29.4%`—2,937 users. Opening the drawer shows real deterministic examples like `user_42_10`: an enterprise user in Mumbai hitting both `variant_a` on checkout and `variant_b` on pricing."*

---

### `1:30 – 2:10` · What-If Blast Radius Lab & GitHub PR Markdown Export

- **Visual / Click Path:**
  1. Click the **What-If Lab** tab. Note the permanent green badge: **`Draft stays in your browser. Nothing is written to Flagsmith.`**
  2. With **`checkout_flow`** selected (or click **Try the demo** to jump straight to the exact values):
     - Set **`variant_a`** slider to **`10.0%`** and **`variant_b`** slider to **`10.0%`** (`control` updates live to **`80.0%`**).
     - Under **Segment Overrides**, click **Disable this override in the draft** on **`enterprise_users`** (turns green: **`Override disabled`**).
  3. Click **Simulate Blast Radius**.
  4. Point to:
     - **Blast Radius KPI:** **`4,773 users`** (**`47.7%`**, **`◆ High (>30%)`**) + measured evaluation timing.
     - **Variant Migrations:** Stacked chart & table (`variant_b -> control` `2,105`, `variant_a -> control` `1,687`, `variant_a -> variant_b` `981`).
     - **Segment Breakdown:** `enterprise_users` marked **`▲ High shock`**.
     - **Overlap Before vs After:** `checkout_flow × pricing_layout` drops from **`29.4% (2,937)`** to **`9.6% (955)`** (`-19.8 pp`, **`Risk resolved`**).
  5. Click **Export PR report** → click **Copy Markdown** → switch to the open GitHub PR tab, paste the Markdown report, and click **Preview** to show the formatted Blast-Radius tables.
- **On-Screen Text Suggestion:**
  - `What-If Diff: 4,773 users flip (47.7% High) · Overlap drops 29.4% → 9.6%`
  - `Zero writes to Flagsmith · Deterministic PR Markdown export`
- **Voiceover Beat:**
  - *"In the **What-If Lab**, every edit stays in memory—nothing touches Flagsmith. Let's tighten `checkout_flow` to an 80/10/10 split and disable the `enterprise_users` override, then click **Simulate Blast Radius**. Instantly we see `4,773` users (`47.7%`, High severity) will migrate—and `checkout_flow × pricing_layout` overlap drops from `29.4%` down to `9.6%`, resolving the collision risk. One click on **Export PR report** gives us a deterministic Markdown summary we can paste straight into our pull request."*

---

### `2:10 – 2:30` · Reuse, One-Command Setup & "Delete Flagsmith" Core

- **Visual / Click Path:**
  1. Switch briefly to your editor/terminal showing [`docker-compose.yml`](../docker-compose.yml) and [`.env.example`](../.env.example) (`cp .env.example .env && docker compose up --build`), or show the hosted **Sandbox** demo link running in a fresh tab.
  2. Highlight [`backend/app/engine.py`](../backend/app/engine.py) (`get_evaluation_result`) and [`backend/app/flagsmith_client.py`](../backend/app/flagsmith_client.py) (`GET /api/v1/environment-document/`).
- **On-Screen Text Suggestion:**
  - `cp .env.example .env && docker compose up --build`
  - `Delete Flagsmith and nothing works — built 100% on Flagsmith OSS.`
- **Voiceover Beat:**
  - *"You can try the hosted Sandbox demo with zero setup, or run the entire Flagsmith OSS + Dry-Run Lab stack locally with `cp .env.example .env && docker compose up --build`. Delete Flagsmith's Environment Document and flag engine, and nothing here works—Dry-Run Lab brings population-scale foresight directly to Open Source Flagsmith. Thanks for watching!"*



> Tip: for the CSV segment of the video, upload `samples/demo_cohort_2000_users.csv` (see `samples/README.md`).
