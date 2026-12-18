#!/usr/bin/env bash
# Run ON YOUR PC before deploying: builds React into frontend/dist (committed to git).
set -euo pipefail
cd "$(dirname "$0")/../frontend"
npm ci
npm run build
echo "Built frontend/dist. Commit it, push, then run scripts/deploy.sh on the server."
