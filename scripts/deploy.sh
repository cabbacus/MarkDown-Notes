#!/usr/bin/env bash
# Run ON THE cPanel SERVER (Terminal / SSH) from the app root, e.g.:
#   cd ~/inkwell && bash scripts/deploy.sh
#
# Build the frontend on your PC first (scripts/build_frontend.sh).
# Code arrives either by `git pull` (if this folder is a git clone) or by
# uploading + extracting the zip made by scripts/package.sh.
set -euo pipefail

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="$(basename "$APP_ROOT")"
cd "$APP_ROOT"

# Virtualenv created by cPanel → Setup Python App: ~/virtualenv/<app root>/<python version>
if [[ -z "${VENV:-}" ]]; then
  VENV="$(ls -d "$HOME/virtualenv/$APP_NAME"/*/ 2>/dev/null | sort -V | tail -1)"
  VENV="${VENV%/}"
fi
if [[ ! -f "$VENV/bin/activate" ]]; then
  echo "Virtualenv not found (looked in ~/virtualenv/$APP_NAME/*). Set VENV=/path/to/venv." >&2
  exit 1
fi

if [[ ! -f .env ]]; then
  echo "Missing $APP_ROOT/.env (see README → Production settings)." >&2
  exit 1
fi

if [[ ! -f frontend/dist/index.html ]]; then
  echo "Missing frontend/dist/index.html. The React app is built on your PC, not here:" >&2
  echo "  run 'bash scripts/package.sh' on your PC, upload inkwell-release.zip here and Extract it." >&2
  exit 1
fi

if [[ "${SKIP_GIT_PULL:-}" == "1" ]]; then
  echo "==> Code uploaded by the GitHub pipeline (SFTP): not pulling"
elif [[ -d .git ]]; then
  echo "==> Pulling latest code"
  git pull --ff-only
else
  echo "==> Not a git clone: using the files already uploaded"
fi

echo "==> Activating $VENV"
# shellcheck disable=SC1091
source "$VENV/bin/activate"

echo "==> Installing Python packages"
pip install --quiet --upgrade pip
pip install --quiet -r backend/requirements.txt

echo "==> Checking settings"
python manage.py check --deploy --fail-level ERROR

echo "==> Migrating database"
python manage.py migrate --noinput
python manage.py createcachetable

echo "==> Collecting static files"
python manage.py collectstatic --noinput -v0
if [[ ! -d staticfiles/assets ]]; then
  echo "staticfiles/assets is missing after collectstatic: is frontend/dist/assets uploaded?" >&2
  exit 1
fi

echo "==> Blocking web access to code folders"
# Apache serves real files in a site's document root directly. If the app root
# is (or is inside) the document root, these keep the code private. Django
# reads these folders from disk, so it is not affected.
for d in backend frontend scripts staticfiles tmp doc logs; do
  [[ -d "$d" ]] && printf 'Require all denied\n' > "$d/.htaccess"
done
if [[ -f .htaccess ]] && grep -q "PassengerAppRoot" .htaccess; then
  # App root == document root: also block the top-level code files.
  if ! grep -q "BEGIN inkwell-protect" .htaccess; then
    cp .htaccess ".htaccess.bak.$(date +%Y%m%d%H%M%S)"
    {
      cat <<'HTACCESS'
# BEGIN inkwell-protect (added by scripts/deploy.sh)
RewriteEngine On
RewriteCond %{HTTPS} !=on
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]
<FilesMatch "(^\.|\.(py|pyc|sh|txt|md|ini|cfg|toml|yml|yaml|json|lock|log|zip|bak.*|example)$)">
  Require all denied
</FilesMatch>
# END inkwell-protect
HTACCESS
      cat .htaccess
    } > .htaccess.new && mv .htaccess.new .htaccess
    echo "    Added protection rules to $(pwd)/.htaccess (backup saved)."
  fi
  echo "    NOTE: the app root is the website's document root. Moving it to ~/inkwell is safer (README step 0)."
fi

echo "==> Restarting app"
mkdir -p tmp && touch tmp/restart.txt
if command -v cloudlinux-selector >/dev/null 2>&1; then
  # Relative to $HOME, as shown in Setup Python App.
  cloudlinux-selector restart --json --interpreter python --app-root "${APP_ROOT#"$HOME"/}" >/dev/null 2>&1 \
    && echo "    Restarted via cloudlinux-selector" || echo "    (cloudlinux-selector restart failed; restart.txt touched)"
fi

echo "==> Done. Check https://docs.mintbig.com/api/health"
