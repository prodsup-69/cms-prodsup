#!/usr/bin/env bash
# Build a Linux release into dist/: one binary + the built frontend.
#   ./deploy/build.sh            → dist/cms-prodsup, dist/pb_public/
# Then copy dist/ to the server (see "Deploy" in the root README.md).
set -euo pipefail
cd "$(dirname "$0")/.."

(cd frontend && pnpm install --frozen-lockfile && pnpm build)   # → backend/pb_public

rm -rf dist && mkdir -p dist
(cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o ../dist/cms-prodsup .)
cp -r backend/pb_public dist/pb_public
cp deploy/run.sh deploy/supervisord.conf deploy/env.example dist/
echo "built dist/"
