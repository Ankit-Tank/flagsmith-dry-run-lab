---
trigger: always_on
description: "Enforce Python, TypeScript, and commit message conventions for Flagsmith Dry-Run Lab."
---

# Code Style & Engineering Rules

## Python (Backend & Scripts)
- Target **Python 3.12** with full type hints on all functions, methods, and module boundaries.
- Format and lint with **ruff** (`ruff check`, `ruff format --check`).
- Use **Pydantic v2** (`BaseModel`, `Field`, `model_validate`) for all schemas and settings.
- Keep modules small, focused, and single-purpose with shallow nesting and explicit error handling.
- Pin exact package versions in `requirements.txt` / `pyproject.toml`.

## TypeScript & React (Frontend)
- Enable TypeScript **`strict`** mode; **never** use `any` (use `unknown` and narrow, or generated types).
- Use **functional React components** with explicit prop types and hooks.
- Generate API contract types from FastAPI OpenAPI schema into `frontend/src/api/types.gen.ts` rather than hand-writing duplicate contracts.
- Lazy-load heavy chart dependencies (`plotly.js-dist-min` / `react-plotly.js`).

## Git & Workflow Hygiene
- Use commit messages formatted as `"phase N: <concise summary>"` (e.g., `"phase 0: add foundation layout, rules, and ci"`).
- Log file moves, renames, or API/architecture deviations in `docs/DECISIONS.md` before or alongside changes.
- Keep `docs/PROGRESS.md` updated at the end of every phase.
