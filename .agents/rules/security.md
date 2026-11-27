---
trigger: always_on
description: "Enforce Flagsmith Dry-Run Lab security, secret hygiene, SSRF prevention, and Docker hardening rules."
---

# Security Rules (SPEC §9)

1. **Secret Hygiene**: Keep `FLAGSMITH_SERVER_KEY` strictly in backend environment variables. Never place keys in frontend code, Vite env vars (`VITE_*`), logs, error bodies, screenshots, fixtures, or git history.
2. **No SSRF / Client-Supplied URLs**: Never accept a URL, host, or port from any client request. `FLAGSMITH_API_URL` is server configuration only.
3. **CORS**: Restrict CORS to explicit origins from `ALLOWED_ORIGINS`. Never use wildcard `*` in production.
4. **Input & Request Limits**: Validate every API payload with Pydantic v2 (clamp or reject). Enforce `MAX_COHORT_SIZE=25000`, body size limits, request timeouts, per-IP rate limits, and `/sync` live-fetch throttling/caching.
5. **Outbound HTTP Controls**: Outbound calls to Flagsmith must target the fixed configured host, enforce HTTPS when not `localhost`, and apply strict timeouts, bounded retries, and a response size cap.
6. **Safe Error Responses**: Use `{ "error": { "code": str, "message": str, "hint": str | null } }`. Never leak keys, raw environment documents, or stack traces.
7. **Container & Supply Chain Hardening**: Use non-root container users, pinned base images, explicit healthchecks, and pinned dependencies with no unused packages. Never bake secrets into Docker images and override any default playground secrets before public exposure.
8. **Secret Scanning**: Run `gitleaks` before commits and in CI; audit git history before submission.
