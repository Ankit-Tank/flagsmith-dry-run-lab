---
description: Run backend, frontend, and secret-scan verification checks and print a pass/fail summary.
---

# /verify — Project Verification Workflow

Run all applicable quality, test, build, and secret-scanning checks for **Flagsmith Dry-Run Lab**.
Skip any check cleanly if its component directory or tooling does not exist yet, and always print a final Pass / Fail / Skipped summary.

## Steps

### 1. Backend Checks (`ruff` + `pytest`)
Check whether `backend/pyproject.toml` or `backend/requirements.txt` exists.
- If **neither exists**, record:
  - `backend ruff`: `SKIPPED (backend not initialized yet)`
  - `backend pytest`: `SKIPPED (backend not initialized yet)`
- If **present**, run inside `backend/` (activating `.venv` if present):
  1. `ruff check .` and `ruff format --check .`
  2. `pytest` (skip only if `backend/tests/` contains no test files yet)
  Record `PASS` or `FAIL` for each.

### 2. Frontend Checks (`lint` + `typecheck` + `vitest` + `build`)
Check whether `frontend/package.json` exists.
- If **absent**, record:
  - `frontend lint`: `SKIPPED (frontend not initialized yet)`
  - `frontend typecheck`: `SKIPPED (frontend not initialized yet)`
  - `frontend vitest`: `SKIPPED (frontend not initialized yet)`
  - `frontend build`: `SKIPPED (frontend not initialized yet)`
- If **present**, run inside `frontend/`:
  1. `npm run lint`
  2. `npm run typecheck`
  3. `npm run test -- --run` (Vitest)
  4. `npm run build`
  Record `PASS` or `FAIL` for each.

### 3. Secret Scan (`gitleaks`)
Check whether `gitleaks` is installed (`command -v gitleaks` / `Get-Command gitleaks`).
- If **not installed**, record:
  - `gitleaks`: `SKIPPED (gitleaks binary not installed)`
- If **installed**, run from repository root:
  - `gitleaks detect --config .gitleaks.toml --no-git`
  - If git commits exist and full history scan is desired: `gitleaks detect --config .gitleaks.toml`
  Record `PASS` or `FAIL`.

### 4. Print Pass / Fail Summary
Print a concise summary table with exact commands run and observed exit statuses:

| Check | Status | Notes |
|---|---|---|
| Backend ruff | PASS / FAIL / SKIPPED | ... |
| Backend pytest | PASS / FAIL / SKIPPED | ... |
| Frontend lint | PASS / FAIL / SKIPPED | ... |
| Frontend typecheck | PASS / FAIL / SKIPPED | ... |
| Frontend vitest | PASS / FAIL / SKIPPED | ... |
| Frontend build | PASS / FAIL / SKIPPED | ... |
| Secret scan (gitleaks) | PASS / FAIL / SKIPPED | ... |

If any executed check failed, fix the issue before marking a phase complete.
