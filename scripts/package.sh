#!/usr/bin/env bash
# Run ON YOUR PC when you deploy without git: builds the frontend and makes
# inkwell-release.zip to upload with cPanel File Manager and extract in the app root.
# Never includes .env, virtualenvs, node_modules or local build output.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

bash scripts/build_frontend.sh

OUT="$ROOT/inkwell-release.zip"
rm -f "$OUT"
zip -qr "$OUT" \
  manage.py passenger_wsgi.py .env.example README.md \
  backend scripts \
  frontend/dist \
  -x '*/__pycache__/*' '*.pyc' 'backend/tests/*'
echo "Created $OUT ($(du -h "$OUT" | cut -f1)). Upload it to the app root, Extract, then run scripts/deploy.sh."
