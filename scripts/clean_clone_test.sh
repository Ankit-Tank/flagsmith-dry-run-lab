#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_SOURCE="${1:-$REPO_ROOT}"
API_PORT="${API_HOST_PORT:-8005}"
API_URL="http://localhost:${API_PORT}"

TMP_DIR="$(mktemp -d 2>/dev/null || mktemp -d -t dryrun-clean-clone)"
CLONE_DIR="${TMP_DIR}/flagsmith-dry-run-lab"

cleanup() {
  local exit_code=$?
  if [ -d "$CLONE_DIR" ]; then
    echo "Tearing down Docker Compose stack in $CLONE_DIR..."
    (cd "$CLONE_DIR" && docker compose down -v --remove-orphans >/dev/null 2>&1 || true)
  fi
  rm -rf "$TMP_DIR"
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

echo "Cloning '$REPO_SOURCE' into '$CLONE_DIR'..."
git clone --depth 1 "$REPO_SOURCE" "$CLONE_DIR"
cd "$CLONE_DIR"

echo "Following README Quickstart: cp .env.example .env && docker compose up -d --build"
cp .env.example .env
docker compose up -d --build

echo "Running scripts/smoke_test.py against $API_URL..."
if command -v python3 >/dev/null 2>&1 && python3 -c "import httpx" >/dev/null 2>&1; then
  python3 scripts/smoke_test.py --api-url "$API_URL" --timeout 180
elif command -v python >/dev/null 2>&1 && python -c "import httpx" >/dev/null 2>&1; then
  python scripts/smoke_test.py --api-url "$API_URL" --timeout 180
else
  echo "Host Python lacks httpx; running smoke_test.py inside the seed container image..."
  docker compose run --rm --no-deps --entrypoint python seed smoke_test.py \
    --api-url "http://simulator-api:8005" --timeout 180
fi

echo "Clean-clone verification PASSED."

