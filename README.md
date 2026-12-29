# Inkwell: docs.mintbig.com

Markdown documents and client feedback tool. Django + DRF backend, React (Vite) frontend, MySQL/MariaDB (cPanel) or PostgreSQL, hosted on cPanel.
Full spec: [doc/inkwell-spec-review.md](doc/inkwell-spec-review.md).

```
.
├── manage.py               Django commands (run from the repo root, locally and on cPanel)
├── passenger_wsgi.py       cPanel "Setup Python App" entry point
├── backend/
│   ├── config/settings/    base.py, dev.py, prod.py (picked by DJANGO_ENV in .env)
│   ├── apps/accounts/      User model: email sign-in, roles (admin/member/viewer)
│   ├── apps/core/          /api/health, React index.html for every non-API route
│   ├── apps/jobs/          background jobs table + `run_jobs` (cron)
│   └── tests/              pytest
├── frontend/               React + TypeScript + Vite (build → frontend/dist, committed)
├── scripts/                build_frontend.sh (your PC), deploy.sh (server)
└── docker-compose.yml      local MariaDB (3307) and Postgres (5433)
```

## Who can read a document

| Reader | How they get in | What they see |
|---|---|---|
| Team | Sign in | Everything in their projects, drafts included |
| Client | Share link from the project's Shares tab | Shared, published documents; notes; history if allowed |
| Anyone | The document is marked **Public** (editor → Settings) | The latest published version of public documents only. No drafts, older versions or notes, and no team names or emails |

A public document's URL is its normal reader address, e.g. `https://docs.mintbig.com/acme/portal/faq`. Turning **Public** off takes effect on the next page load.

## Notes

Clients and the team leave notes on published documents in the reader. Public visitors can't.

**What a note can be on**

| On | How to add it | Shows in the reader as |
|---|---|---|
| A passage | Select text, then **+ Add note** | The text highlighted |
| A section: heading, paragraph, list item, table row, quote or code block | Hover it and click the note button in the left margin (on phones: tap it, then the button at the right) | A pin with the count in the right margin, and a bar beside the block |
| An image | Hover it and click **Note** on its corner, or use the margin button | A pin beside the image; a thumbnail in the panel, Inbox and emails |
| Nothing in particular | Type in the notes panel without choosing anything | Only in the notes panel ("General notes") |

**Keyboard:** press <kbd>N</kbd> in the reader to pick a section, <kbd>↑</kbd> <kbd>↓</kbd> (or <kbd>J</kbd> <kbd>K</kbd>) to move, <kbd>Enter</kbd> to write the note, <kbd>Esc</kbd> to stop. <kbd>/</kbd> searches the project.

**Reading notes**
- Hover a pin to preview its notes; click it to open them (click again for the next one on that block).
- In the notes panel, filter by **Open / All** and by **section**. Clicking a note's quote scrolls to it in the document.
- **Who can see it:** clients' notes are seen by the client and the team. Team notes are *Team only* unless you pick *Team and client*; replies to a client's note reach them unless marked team only.
- **Status:** *Open*, *Resolved* (in a version), *Won't fix*, or *Outdated*. When you publish a new version, open notes move to it if their text (or image) is still there and become *Outdated* if not. Tick notes in the Publish panel to mark them resolved in that version.

**For the team**
- **Inbox** (left menu) lists notes across your projects, newest activity first, with section names and image thumbnails.
- **Emails:** editors get an email for each client note (or a daily summary, under *Account → Client note emails*); clients get one when the team replies to their note. Emails say which section or image the note is on.
- **Editor:** the Notes button opens the same panel next to your draft; clicking a note selects that passage in the Markdown. In the Publish panel, **Show in draft** does the same.
- **CSV:** the download button in the notes panel exports every note on the document (with replies, sections and links) for a spreadsheet.

**Links:** hover a heading and click its link button to copy a link to that section (`…/faq#pricing`). A note's own link is `…/faq?note=123`; it opens the document with that note focused.

---

## Local development

Requirements: Python 3.14 (same as cPanel), Node 20.19+ or 22.12+ (Vite 8; CI uses Node 24), Docker, [uv](https://docs.astral.sh/uv/) (or plain `pip`).

```bash
# one-time
cp .env.example .env                       # then set SECRET_KEY
docker compose up -d mariadb               # MariaDB on localhost:3307 (same as production)
uv venv -p 3.14 .venv && uv pip install -p .venv -r backend/requirements-dev.txt
.venv/bin/python manage.py migrate
.venv/bin/python manage.py createcachetable
.venv/bin/python manage.py createsuperuser # your admin login (email + password)
(cd frontend && npm install)

# every day
docker compose up -d mariadb               # the container doesn't restart on its own after a reboot
# then two terminals
.venv/bin/python manage.py runserver       # Django on :8000
cd frontend && npm run dev                 # open http://localhost:5173
```

- Vite (5173) forwards `/api` and `/admin` to Django (8000), so it's all one origin.
- Django admin: http://localhost:5173/admin/
- Background jobs locally: `.venv/bin/python manage.py run_jobs`

**Tests and checks**
```bash
.venv/bin/pytest                           # backend
cd frontend && npm run lint && npm test && npm run build   # frontend: lint, unit tests (Vitest), build
```

---

## Deploying to cPanel (first time)

Your account: cPanel user **`ecomdev`**, subdomain **`docs.mintbig.com`** with document root `/home/ecomdev/docs.mintbig.com`.

### 0. Folder layout: keep the code OUT of the document root
```
/home/ecomdev/
  inkwell/                     ← app root: code, .env, staticfiles   (NOT reachable from the web)
  virtualenv/inkwell/3.14/     ← created by Setup Python App
  docs.mintbig.com/            ← document root: only .htaccess (cPanel/Passenger writes it)
```
> ⚠️ Don't use `/home/ecomdev/docs.mintbig.com` as the **Application root**. Apache serves real files that sit in the
> document root directly, so `.env` (database password, secret key) or source files could be downloaded at
> `https://docs.mintbig.com/.env`. If you already created the app with that root, delete it in *Setup Python App*
> and create it again as in step 4 (nothing is lost, no code is deployed yet).

**Don't create a Node.js app** (*Setup Node.js App*). React is built on your PC and Django serves the built files.
A Node app on this domain isn't needed, can catch URLs meant for Django, and Node 20 on cPanel is older than
Vite 8 needs (`^20.19` or `>=22.12`). If you made one, remove it.

### 1. Subdomain + HTTPS
1. *Domains* → `docs.mintbig.com` (done ✓).
2. *SSL/TLS Status* → tick `docs.mintbig.com` → **Run AutoSSL** → wait for a valid certificate.

### 2. Database (MySQL / MariaDB)
cPanel's PostgreSQL on this server is **9.6**, and Django 5.2 needs 14+, so production uses **MySQL/MariaDB**.
The app supports both; the driver (PyMySQL) is pure Python and installs without compilers.

*MySQL® Databases* (check the server version in the right sidebar under *Database Server*: needs **MariaDB 10.5+** or **MySQL 8.0.11+**):
1. **Create New Database** `inkwell` → `ecomdev_inkwell`.
2. **Add New User** `inkwell` + strong password → `ecomdev_inkwell`.
3. **Add User To Database** → tick **ALL PRIVILEGES**.

### 3. Python app
*Setup Python App → Create Application*
| Field | Value |
|---|---|
| Python version | **3.14** |
| Application root | **`inkwell`** |
| Application URL | `docs.mintbig.com` (leave the path after it empty) |
| Application startup file | `passenger_wsgi.py` |
| Application Entry point | `application` |

Click **Create**. cPanel shows the command to enter the environment, which should now be:
`source /home/ecomdev/virtualenv/inkwell/3.14/bin/activate && cd /home/ecomdev/inkwell`

### 4. Upload the code (pick one)

**A. Without git (works today)**
1. On your PC: `bash scripts/package.sh` → creates `inkwell-release.zip` (frontend built, no secrets).
2. cPanel *File Manager* → open `/home/ecomdev/inkwell` → **Upload** the zip → right-click → **Extract** → overwrite.
   (It replaces the `passenger_wsgi.py` cPanel created; that's expected.)

**B. With git (later, nicer)**: push to a **private** GitHub repo, then in *Terminal*:
```bash
ssh-keygen -t ed25519 -f ~/.ssh/inkwell_deploy -N ""   # add ~/.ssh/inkwell_deploy.pub as a read-only Deploy key on GitHub
printf 'Host github.com\n  IdentityFile ~/.ssh/inkwell_deploy\n' >> ~/.ssh/config
cd ~ && rm -rf inkwell.tmp && git clone git@github.com:<you>/inkwell.git inkwell.tmp
cp -a inkwell.tmp/. inkwell/ && rm -rf inkwell.tmp
```
From then on `scripts/deploy.sh` does `git pull` automatically.

### 5. Production settings
Create `/home/ecomdev/inkwell/.env` (*File Manager → + File*, or `nano ~/inkwell/.env`):
```ini
DJANGO_ENV=prod
DEBUG=false
SECRET_KEY=<run: python3 -c "import secrets; print(secrets.token_urlsafe(50))">
DATABASE_URL=mysql://ecomdev_inkwell:<db-password>@localhost:3306/ecomdev_inkwell
ALLOWED_HOSTS=docs.mintbig.com
CSRF_TRUSTED_ORIGINS=https://docs.mintbig.com
SITE_URL=https://docs.mintbig.com
DEFAULT_FROM_EMAIL=Inkwell <docs@mintbig.com>
EMAIL_HOST=mail.mintbig.com
EMAIL_PORT=465
EMAIL_USE_SSL=true
EMAIL_HOST_USER=docs@mintbig.com
EMAIL_HOST_PASSWORD=<mailbox password>
CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>
CLOUDINARY_FOLDER=inkwell
TIME_ZONE=Asia/Kolkata
DAILY_SUMMARY_HOUR=8
```
- `TIME_ZONE` + `DAILY_SUMMARY_HOUR`: when the daily client-note summary goes out (8:00 in that time zone),
  for people who chose *Account → Client note emails → Daily summary*. The `run_jobs` cron below sends it;
  no extra cron job is needed.
- `CLOUDINARY_URL` is on the Cloudinary dashboard (*API Keys → API environment variable*). Without it, pasting
  images shows "Image uploads aren't set up yet". Locally, use `CLOUDINARY_FOLDER=inkwell-dev` so test uploads
  stay apart from production.
- Create the mailbox `docs@mintbig.com` in *Email Accounts* first (or use another one you have).
- URL-encode special characters (`@ : / # ?`) in the DB password inside `DATABASE_URL`.
- Then: `chmod 600 ~/inkwell/.env`
- Keep `SECRET_KEY` the same once set: client share links are derived from it, so changing it turns off every link already sent (clients then need a new one).

### 6. Install, migrate, create your admin
In *Terminal*:
```bash
source /home/ecomdev/virtualenv/inkwell/3.14/bin/activate && cd /home/ecomdev/inkwell
bash scripts/deploy.sh
python manage.py createsuperuser        # your email + password → first Admin
```

### 7. Force HTTPS
Edit `/home/ecomdev/docs.mintbig.com/.htaccess` and add **at the very top** (keep the Passenger block below it):
```apache
RewriteEngine On
RewriteCond %{HTTPS} !=on
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]

# deny dotfiles just in case
<FilesMatch "^\.">
  Require all denied
</FilesMatch>
```
After a few days of HTTPS working, add `SECURE_HSTS_SECONDS=31536000` to `.env` and redeploy.

### 8. Background jobs (cron): retries failed emails and sends the daily note summary
*Cron Jobs → Add New Cron Job* → *Once Per Minute* (`* * * * *`):
```
cd /home/ecomdev/inkwell && /home/ecomdev/virtualenv/inkwell/3.14/bin/python manage.py run_jobs >> /home/ecomdev/logs/inkwell-jobs.log 2>&1
```
Run `mkdir -p ~/logs` once first.

### 9. Check
- https://docs.mintbig.com/api/health → `{"status":"ok","database":true,...}`
- https://docs.mintbig.com/login → sign in with the superuser → **Team** → invite yourself at another address to test email
- https://docs.mintbig.com/.env → must be **403/404**, never the file

---

## Deploying updates

```bash
# your PC
bash scripts/package.sh                    # no git: upload + extract the zip in ~/inkwell
# or: bash scripts/build_frontend.sh && git commit -am "..." && git push

# cPanel Terminal
cd ~/inkwell && bash scripts/deploy.sh     # (git pull if it's a clone) → pip → migrate → collectstatic → restart
```

### Automatic deploys (GitHub Actions)
`.github/workflows/deploy.yml` runs on every push:

1. **Tests**: backend tests on MariaDB, a missing-migrations check, frontend lint + typecheck + build. Pull requests stop here.
2. **Deploy** (pushes to `main` only, after the tests pass): builds the frontend, uploads the code over SFTP,
   runs `scripts/deploy.sh` on the server over SSH (pip → migrate → collectstatic → restart), then checks `/api/health`.

The upload never touches `.env`, `logs/`, `tmp/`, `staticfiles/` or the `.htaccess` files on the server.
Files deleted from the repo are also deleted on the server inside `backend/`, `scripts/` and `frontend/dist/`.

One-time setup, in GitHub → the repository → *Settings*:

- *Secrets and variables → Actions → Secrets*: `SFTP_HOST`, `SFTP_PORT`, `SFTP_USERNAME`, `SFTP_PASSWORD`.
- Recommended, same place: `SFTP_KNOWN_HOSTS`, the server's public host key, so the pipeline can't be fooled by
  a fake server. On your PC run `ssh-keyscan -p <port> <host>` and paste the line(s) it prints.
- *Secrets and variables → Actions → Variables*: `DEPLOY_PATH` = the app root on the server
  (e.g. `/home/ecomdev/inkwell`), `SITE_URL` = `https://docs.mintbig.com`.
- cPanel: the account needs **SSH access** (cPanel → *SSH Access* / *Terminal*), not SFTP alone, because the
  deploy step runs `scripts/deploy.sh` there. `.env` and the Python app (Setup Python App) must already exist.
- Optional: *Environments → production → Required reviewers* makes each deploy wait for your approval.

Watch a run under the repository's *Actions* tab. A failed step shows its log; nothing is deployed if tests fail.

## Troubleshooting
| Problem | Fix |
|---|---|
| "Incomplete response" / 500 after creating the app | Read `~/inkwell/stderr.log`; check `.env` exists with `DJANGO_ENV=prod` |
| `DisallowedHost` | `ALLOWED_HOSTS=docs.mintbig.com` in `.env` |
| "CSRF verification failed" on sign-in | `CSRF_TRUSTED_ORIGINS=https://docs.mintbig.com`, and open the site over https |
| "React build was not found" | `frontend/dist` missing: rebuild (`scripts/package.sh`) and upload again |
| No invite email arrives | Admin → *Jobs* shows the error; check `EMAIL_*` in `.env`, the cron job, and spam folder; SPF/DKIM in *Email Deliverability* |
| `PostgreSQL 14 or later is required (found 9.6)` | Use MySQL: `DATABASE_URL=mysql://...` (step 2) |
| `Access denied for user` | User not added to the database with ALL PRIVILEGES, or the password needs URL-encoding |
| Changes not showing | `touch ~/inkwell/tmp/restart.txt` or **Restart** in Setup Python App |
| Locally: `Can't connect to MySQL server on '127.0.0.1' ([Errno 111] Connection refused)` from `runserver` or `pytest` | The MariaDB container isn't running (e.g. after a reboot): `docker compose up -d mariadb` |
