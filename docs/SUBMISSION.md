# Submission Checklist — Toggle Wars (Track 3)

> **Hard Deadline:** **Nov 29, 2026, 8:00 PM IST**  
> **Target Submission Cutoff (90 minutes early):** **Nov 29, 2026, 6:30 PM IST**

---

## Pre-Submission Checklist

- [ ] **Track Selection:** Tick **ONLY Track 3 (Build on Open Source Flagsmith)** on the hackathon submission form.
  - Do **NOT** tick Track 1, Track 2, or Track 4.
- [ ] **Flagsmith Repository Starred:** Star the official [`Flagsmith/flagsmith`](https://github.com/Flagsmith/flagsmith) GitHub repository from your submitting GitHub account.
- [ ] **Public GitHub Repository:** Confirm `https://github.com/Ankit-Tank/flagsmith-dry-run-lab` is **Public** and `main` is pushed with all Phase 10 updates and clean CI checks.
- [ ] **`README.md` Complete:**
  - Setup steps (`git clone`, `cp .env.example .env`, `docker compose up --build`) verified via clean-clone test.
  - "How Flagsmith is used" & "Delete Flagsmith test" clearly written.
  - Replace `[TBD ...]` placeholders at the top of `README.md` with your real **Live Demo URL** and **Demo Video URL** before final push.
- [ ] **Demo Video Uploaded & Verified:**
  - Recorded per [`docs/DEMO_SCRIPT.md`](DEMO_SCRIPT.md) (~2m 30s, 1080p, clear audio, zero secrets visible).
  - Uploaded (YouTube unlisted/public, Loom, or Drive public link) and verified playable in an **Incognito/Private** window without login.
- [ ] **Live Demo Link Verified in Incognito:**
  - Deployed per [`docs/DEPLOYMENT.md`](DEPLOYMENT.md) and verified with `scripts/verify_deployment.py --ui-url ... --api-url ...`.
  - Opened in a fresh **Incognito/Private** browser window: Sandbox auto-syncs & renders Population Flow, Overlap Exposure, and What-If Lab with zero CORS/Console errors and zero exposed secrets.
- [ ] **Teammate Registration:** Confirm solo entry registration (only you listed on the submission team).
- [ ] **Early Submission:** Submit the completed form **at least 90 minutes before the deadline** (by **6:30 PM IST on Nov 29, 2026**).
- [ ] **Confirmation Evidence:** Save a full-page screenshot (and confirmation email/receipt if provided) of the submitted form confirmation.

