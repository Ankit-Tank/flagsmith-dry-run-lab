#!/bin/sh
set -eu

raw_url="${API_BASE_URL:-http://localhost:8005}"
clean_url=$(printf '%s' "$raw_url" | tr -d '\r\n"\\' | sed 's/[[:space:]]*$//')

cat <<EOF > /usr/share/nginx/html/config.js
window.__APP_CONFIG__ = {
  API_BASE_URL: "${clean_url}"
};
EOF
