#!/usr/bin/env bash
# Start the server with settings from ./.env (SMTP, APP_URL, HTTP_ADDR).
set -euo pipefail
cd "$(dirname "$0")"
set -a; [ -f .env ] && . ./.env; set +a
exec ./cms-prodsup serve --http="${HTTP_ADDR:-127.0.0.1:8090}"
