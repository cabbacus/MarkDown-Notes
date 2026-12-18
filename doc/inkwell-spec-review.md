# Inkwell: Markdown docs and client feedback tool (spec v4)

> Revised 2026-12-18.
> v4.2: domain `docs.mintbig.com` (§2.1) and hosting on managed cPanel (§2.2).
> v4.1: automatic image upload on paste or drop (§5.4), image slots for missing images (§5.5), editor helpers (§5.6).
> Changes from v3: documents are grouped by **Client → Project → Section → Document → Version**; readable URLs `docs.mintbig.com/{client}/{project}/{doc}`; a **reader sidebar** that lists sections, documents and versions; version labels like **v1.0 / v1.1 / v2.0**; **copy and paste from any source**; client sharing now covers a **whole project**.

---

## 1. What this is

An internal tool for writing requirement documents, specs and other Markdown files **for each client and project**, and getting feedback from clients on them.

- **No public sign-up.** The admin invites staff and colleagues, or creates their accounts directly.
- Work is organised as **Client → Project → Section → Document → Version**.
- Team members write documents (title + Markdown + images) and can **paste content from anywhere**.
- Published documents are read at **readable URLs** with a **sidebar** of the project's sections, documents and versions.
- Clients get an **emailed link with a token**. They **don't log in**. They can read the project's published documents and **add notes and replies**, but **can't edit** them.
- The team replies to notes, updates the document, and publishes a **new version** (v1.1, v1.2, v2.0, …).

---

## 2. Tech stack

| Concern | Choice | Notes |
|---|---|---|
| Backend | **Django 5 + Django REST Framework** | Built-in sign-in, admin site, migrations, email |
| Frontend | **React + Vite + TypeScript** | TanStack Query, React Router |
| Markdown editor | CodeMirror 6 | Custom paste handling (§5) |
| Markdown preview / reader | `react-markdown` + `remark-gfm` + `rehype-sanitize` + `rehype-highlight` + `rehype-slug` | One shared setup in `lib/markdown.ts` |
| Converting rich text to Markdown on paste | `turndown` + `turndown-plugin-gfm` | Google Docs, Notion, Word, web pages, chat tools |
| Server-side rendering | `markdown-it-py` (no raw HTML) + `nh3` | Emails, content checks |
| Database | **MySQL / MariaDB** on cPanel (its PostgreSQL is 9.6, below Django's minimum of 14); PostgreSQL 14+ also supported | Driver: PyMySQL (pure Python) |
| Images | **Cloudinary** | Upload requests signed by Django; files go from the browser straight to Cloudinary, never through cPanel |
| Email | `django-anymail` → **Resend** (or cPanel SMTP) | From `docs@mintbig.com` |
| Background jobs | **Database job table + cPanel cron** (every minute) | No Redis or long-running workers on cPanel (§2.2) |
| Static files | React build served by Django with **WhiteNoise** | |
| Sign-in style | Django session cookies + CSRF | React and the API on the same domain |
| Rate limiting | `django-ratelimit` (database cache) | |

### 2.1 Domain
- **Production URL:** `https://docs.mintbig.com`
- **Reader links:** `docs.mintbig.com/{client}/{project}/{doc}[/v1.1]`
- **Team area:** `docs.mintbig.com/app/…`; **client links:** `docs.mintbig.com/s/<token>`
- **DNS:** the `docs` subdomain is created in cPanel → *Domains*; the A record points to the cPanel server.
- **HTTPS:** cPanel **AutoSSL** (Let's Encrypt / Sectigo) for `docs.mintbig.com`; HTTP → HTTPS redirect; `SECURE_HSTS_SECONDS` set once HTTPS is confirmed working.
- **Cookies:** cover only `docs.mintbig.com` (`SESSION_COOKIE_DOMAIN = None`), never `.mintbig.com`, so the main site and this tool don't share cookies.
- **Email sender:** `Inkwell <docs@mintbig.com>`; **SPF + DKIM + DMARC** records for `mintbig.com` (cPanel → *Email Deliverability*, plus the Resend records if using Resend).
- **Django settings:** `ALLOWED_HOSTS = ["docs.mintbig.com"]`, `CSRF_TRUSTED_ORIGINS = ["https://docs.mintbig.com"]`, `SITE_URL = "https://docs.mintbig.com"` (used in email links).

### 2.2 Hosting on managed cPanel
Yes, this runs on cPanel **if the plan has "Setup Python App"** (CloudLinux + Passenger), which most managed cPanel hosts offer.

**Check in your cPanel first**
| Need | Where to look in cPanel | If it's missing |
|---|---|---|
| **Setup Python App**, Python **3.11+** (using 3.14) | *Software → Setup Python App* | Ask the host to enable it; otherwise use a small VPS |
| **SSH / Terminal** | *Advanced → Terminal* or *SSH Access* | Deploy with *Git Version Control* + the Python App "Run pip install" button (harder) |
| **PostgreSQL** | *Databases → PostgreSQL Databases* | Use **MySQL / MariaDB** (Django supports it fully), or an external Supabase Postgres if outgoing port 5432/6543 is allowed |
| **Cron jobs** | *Advanced → Cron Jobs* | Needed for emails and background jobs |
| **Git Version Control** | *Files → Git Version Control* | Upload a zip, or `git pull` over SSH |
| **AutoSSL** | *Security → SSL/TLS Status* | Ask the host |
| Memory / CPU limits | *Resource Usage* | 1 GB+ RAM is comfortable for this app |

**How it's set up on cPanel**
```
/home/<cpanel-user>/
  inkwell/                      ← app root (Setup Python App → Application root)
    passenger_wsgi.py           ← Passenger entry point: from config.wsgi import application
    backend/ …                  ← Django project
    frontend/dist/              ← React build (built on your PC or in CI, then uploaded)
    staticfiles/                ← collectstatic output (served by WhiteNoise)
    .env                        ← secrets (outside public_html, never committed)
  virtualenv/inkwell/3.14/      ← created by Setup Python App
  docs.mintbig.com/             ← subdomain document root (only .htaccess, made by Passenger)
```
- **Setup Python App:** Python 3.14 · Application root `inkwell` · Application URL `docs.mintbig.com` · Startup file `passenger_wsgi.py` · environment variables entered in the form, or read from `.env`.
- **React:** `npm run build` happens **on your PC or in GitHub Actions** (shared hosting usually can't run Node builds). The `dist/` folder is deployed, Django serves its `index.html` for every non-`/api` route, and WhiteNoise serves the JS/CSS.
- **Background jobs on cPanel:** a simple `Job` table (send email, import external image, daily summary). A cPanel cron job runs every minute:
  ```
  * * * * * cd ~/inkwell && ~/virtualenv/inkwell/3.14/bin/python manage.py run_jobs >> ~/logs/jobs.log 2>&1
  ```
  Urgent emails (invites, share links) are also sent **right away** if the email API answers quickly; the cron job retries anything that failed.
- **Cache / rate limiting:** Django's database cache (no Redis needed).
- **Uploads:** images go from the browser **straight to Cloudinary**, so cPanel upload size limits don't apply to images. `.md` uploads (≤ 1 MB) go through Django.

**Deploying (each release)**
```bash
# on your PC
cd frontend && npm ci && npm run build          # makes frontend/dist
git add -A && git commit -m "release" && git push

# on cPanel (Terminal / SSH)
cd ~/inkwell && git pull
source ~/virtualenv/inkwell/3.14/bin/activate
pip install -r backend/requirements.txt
python manage.py migrate
python manage.py collectstatic --noinput
touch tmp/restart.txt                            # restarts the Passenger app
```
(This can later be one `deploy.sh` script, or a GitHub Action that deploys over SSH.)

**cPanel limitations to know about**
- Passenger **puts the app to sleep when idle**, so the first request after a quiet spell takes 1–3 s. That's fine for an internal tool.
- **No WebSockets / long-running workers**, so live updates (e.g. new notes) work by **polling every 30 s**, not instant push.
- Resource limits (CPU, memory, number of processes) are shared. Fine for a team plus clients, not for heavy traffic.
- If you outgrow it: the same code moves to a VPS / Render without changes, because jobs, cache and static files only use standard Django (the cron job just runs there instead).

**Local development** still uses Docker Compose (Postgres + Django + Vite) on your PC. Production is cPanel.

---

## 3. Accounts, invites and roles

### 3.1 Roles across the whole site
| Role | Can do |
|---|---|
| **Admin** | Everything: users, clients, projects, settings, all documents |
| **Member** | Work in the projects they belong to: create and edit documents, publish, share with clients |
| **Viewer** | Read and comment (internal notes) in the projects they belong to |

### 3.2 Project membership
- Team members are added **per project** as `editor` or `viewer` (admins see everything).
- The dashboard shows only the clients and projects you belong to.

### 3.3 Invites
1. Admin → **Team → Invite**: email + role (+ projects to add them to).
2. An `Invite` with a random, hashed, single-use token tied to that email, valid 7 days.
3. Email → `https://docs.mintbig.com/invite/<token>` → set name + password → signed in.
4. Re-send (new token) or revoke pending invites.
- Alternative: the admin creates the user with a temporary password they must change.

### 3.4 Sign-in
- `/login`: email + password. No sign-up page. Password reset by email.
- Disabled users can't sign in; their documents stay.
- Optional later: two-factor login.

---

## 4. Clients, projects, sections and documents

### 4.1 How things are organised
```
Client            Acme Corp                     slug: acme
└─ Project        Payment Portal                slug: payment-portal
   ├─ Section     Requirements                  slug: requirements
   │  ├─ Doc      Initial requirements          slug: initial-requirements
   │  │  ├─ v1.2  (latest)
   │  │  ├─ v1.1
   │  │  └─ v1.0
   │  └─ Doc      Payments API requirements
   │     └─ v1.0
   ├─ Section     Design
   │  └─ Doc      Screen flows
   └─ Section     Meeting notes
      └─ Doc      Kick-off 2026-12-10
```

| Item | Fields | Notes |
|---|---|---|
| **Client** | name, slug, logo (Cloudinary), contacts (name + email), notes | slug unique across the site |
| **Project** | client, name, slug, description, status (active/archived) | slug unique within the client |
| **Section** | project, name, slug, order | The top-level sidebar menu ("Requirements", "Design", …). Optional; documents without a section sit at the project root |
| **Document** | project, section, title, slug, order, draft content | slug unique within the project; one document has many versions |
| **Version** | document, label `vMAJOR.MINOR`, content, change note | Never changes after publishing |

- Sections and documents can be **reordered by drag and drop** in the sidebar (team only).
- A document can be **moved** to another section. Moving it to another project changes its URL; a redirect is added automatically.
- **Templates (optional):** creating a new project can add default sections (Requirements, Design, Meeting notes) and a starter "Requirements" document.

### 4.2 Version labels (v1.0, v1.1, v2.0)
- The first publish is **v1.0**.
- Each later publish asks: **Minor** (v1.1 → v1.2) or **Major** (v1.x → v2.0). Minor is the default.
- Stored as `major` + `minor` integers, plus an internal `seq` that always goes up, for ordering.
- Optional **change note** on every publish ("Added refund flow, removed SMS OTP").
- **Restore** copies an old version into the draft; publishing it creates a new version (e.g. restoring v1.0 publishes as v1.3).

### 4.3 Writing
- Fields: title, slug (generated from the title, editable), section, Markdown content.
- Editor and preview side by side, autosave of the draft, a warning before leaving with unsaved changes.
- **Save draft**: clients never see it. **Publish**: creates the next version.
- **Upload `.md` / `.markdown`**: creates a document (images handled as in §5.3).
- **Archive / delete** (soft delete; admin can restore).

### 4.4 Changing a slug
- Client, project and document slugs can be changed. The old path is saved in `SlugRedirect` and **redirects with a 301**, so links that were already shared keep working.
- **Reserved words** that can't be a client slug: `app`, `api`, `admin`, `login`, `logout`, `invite`, `reset`, `forgot-password`, `s`, `static`, `staticfiles`, `media`, `assets`, `health`, `backend`, `frontend`, `scripts`, `doc`, `tmp`, `logs` (the last ones are folders on the server).

---

## 5. Copy and paste (from any source)

### 5.1 Pasting into the editor
| You paste… | What happens |
|---|---|
| **Plain Markdown** (from VS Code, GitHub, ChatGPT, Claude, another Inkwell doc, …) | Inserted as it is |
| **Rich text / HTML** (Google Docs, Notion, Word, Confluence, web pages) | Converted to clean Markdown with `turndown` + GFM (headings, lists, tables, links, code, bold/italic) |
| **Ctrl/Cmd + Shift + V** | Always pasted as plain text, with no conversion |
| **An image or screenshot** from the clipboard | **Uploaded to Cloudinary automatically**, and the link is inserted for you. No manual steps (§5.4) |
| **Image files** dragged in, or copied from the file manager | Same automatic upload; several at once are fine (§5.4) |
| **Markdown with outside image URLs** | A bar appears: *"3 external images found: Import to Cloudinary?"*. Importing keeps them working even if the original link expires (e.g. temporary chat or private GitHub URLs) |
| **Markdown with local or relative image paths** (`./img/a.png`, `C:\shots\a.png`) | Each one becomes an **image slot** in the preview: paste, drop or browse to fill it (§5.5) |
| **Markdown with embedded base64 images** (`data:image/png;base64,…`) | Uploaded to Cloudinary automatically and replaced with the link, which keeps the document small |
| **A single URL over selected text** | Turns the selection into `[text](url)` |

Rules: pasted HTML is **never** kept as raw HTML. It's always converted to Markdown and then sanitized when rendered.

### 5.2 Copying out
- **Copy Markdown**: the whole document (or a chosen version) as raw Markdown.
- **Copy** button on every code block.
- **Copy link** next to every heading (`…/initial-requirements#payment-flow`).
- **Copy page link**: copies the page URL (team) or the client's share link.
- **Download**: `.md` (later: PDF).

### 5.3 Images (Cloudinary)
- Pasting, dragging, the "Insert image" button and importing external images all go through **signed uploads** (`POST /api/uploads/sign`; the secret stays on the server).
- Folder: `inkwell/<client>/<project>/<document_id>/`.
- Allowed: png, jpg, jpeg, gif, webp (svg only as `<img>`); max 10 MB.
- Every image is recorded in `DocumentAsset`. Rendering uses `f_auto,q_auto,w_<max>` and `loading="lazy"`; only `https:` images are rendered.

### 5.4 Automatic upload when pasting or dropping images
**Goal:** you never visit Cloudinary or copy a link by hand. Press **Ctrl/Cmd + V** on a screenshot and the image is in the document.

**Flow**
```
Ctrl+V / drop image
   │
   ├─ 1. A placeholder goes in at the cursor right away:
   │      ![Uploading screenshot-2026-12-18-1432.png…](uploading:7f3a)
   │      the preview shows a grey box with a progress bar (0–100%)
   │
   ├─ 2. In the background: POST /api/uploads/sign → upload straight to Cloudinary (with progress)
   │      → POST /api/documents/<id>/assets   (saves the DocumentAsset)
   │
   └─ 3. The placeholder is replaced with the real link:
          ![screenshot-2026-12-18-1432](https://res.cloudinary.com/<cloud>/image/upload/f_auto,q_auto/inkwell/acme/payment-portal/<doc>/<id>.png)
```

**Details**
- **Works for:** clipboard screenshots (Win+Shift+S, Cmd+Shift+4, Snipping Tool, browser "Copy image"), files copied from the file manager, files dragged onto the editor **or** the preview, and the toolbar button / **Ctrl+Shift+I** file picker.
- **Several images:** paste or drop several files; each gets its own placeholder, at most 3 upload at a time.
- **Alt text:** taken from the file name; screenshots get `screenshot-YYYY-MM-DD-HHmm`. You can edit it later (see image tools below).
- **Keep typing:** the editor isn't blocked while uploading. Placeholders keep their place even if you edit the text around them.
- **Failure:** the placeholder turns red with **Retry** and **Remove**. A failed upload never leaves a broken link behind.
- **Autosave and publish:** placeholders that are still uploading are **never saved** as part of the draft. Publish waits for uploads to finish (or asks you to cancel them).
- **No duplicates:** the file's SHA-256 hash is checked first. If the same image was already uploaded for this project, the existing link is reused and nothing is uploaded again.
- **Shrink before uploading:** images wider than 2560 px are scaled down in the browser before upload (keeps uploads fast). Cloudinary `f_auto,q_auto` takes care of the final format and quality.
- **Undo:** Ctrl+Z removes the inserted image in one step.

**Image tools** (click any image in the preview)
- **Replace**: paste or drop a new image onto it; it uploads and swaps the link.
- **Alt text / caption**: edit in place.
- **Size**: Small / Medium / Full; this changes the Cloudinary transform in the URL (`w_480`, `w_960`, none), so the Markdown stays plain.
- **Copy image link**, **Open original**, **Delete** (removes it from the Markdown; the Cloudinary file is cleaned up later if no document uses it any more).

### 5.5 Image slots for missing images
**Goal:** when you paste or upload Markdown that refers to images the app doesn't have yet, it shows you exactly where each image goes and lets you fill it in one step.

**What counts as a missing image**
- Relative paths: `./img/login.png`, `images/flow.jpg`, `../assets/x.webp`
- Local paths: `C:\Users\me\shot.png`, `/home/me/shot.png`, `file:///…`
- Links that don't work outside the app where you copied the Markdown: `blob:…`, `attachment:…`, `[[image.png]]` (Obsidian style; turned into normal image syntax)

**How it looks in the preview**
```
┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┐
   🖼  login-screen.png
   Image missing. Paste (Ctrl+V), drop a file here, or
   [Browse]   [Paste URL]   [Remove]
└ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┘
```
- Each slot shows the **file name** taken from the path, so you know which screenshot to paste.
- **Click the slot, then Ctrl+V**: the clipboard image is uploaded (same flow as §5.4), and **that exact reference** in the Markdown is replaced with the Cloudinary link. If the same path appears several times, every occurrence is replaced.
- **Drop a file** onto the slot: same.
- **Paste URL**: uses an `https` link (with an option to import it to Cloudinary).
- **Remove**: deletes the image line from the Markdown.
- In the editor, lines with a missing image get a small **⚠ marker in the margin**. Clicking it jumps to the slot.

**Fill many slots at once: the "Missing images" panel**
- A bar above the editor: **"5 images missing: [Fix now]"** opens a panel listing every slot.
- **Drop several files (or a folder / `.zip`) on the panel** → they're **matched by file name** (`login-screen.png` ↔ `./img/login-screen.png`, ignoring case and extension) → matching slots are filled automatically; anything left over can be assigned by hand.
- Progress per slot; the counter goes down as slots are filled.

**When uploading a `.md` file**
- The upload dialog also accepts the **images or the folder / `.zip` next to it**. Those are matched by file name straight away, so most documents arrive with no missing images at all.
- Anything still missing becomes a slot as above.

**At publish**
- If slots are still empty: *"2 images are still missing. [Fix now] [Publish anyway]"*.
- *Publish anyway* shows readers a neutral "Image not available" box, never a broken-image icon or the local path.

### 5.6 Editor shortcuts and helpers (makes editing easy)
- Toolbar: headings, bold, italic, link, list, checklist, table, code block, quote, **image**, horizontal rule; all with keyboard shortcuts.
- **Table helper**: insert a table by picking a grid size; Tab moves between cells; columns line up automatically when saved.
- **Slash menu**: type `/` at the start of a line → heading, table, image, code, callout, divider.
- **Callouts**: `> [!NOTE]`, `> [!WARNING]` rendered as styled boxes (GitHub style).
- **Format**: one click tidies the Markdown (prettier-markdown: list markers, spacing, tables).
- **Preview modes**: side by side / editor only / preview only; scrolling stays in sync; clicking in the preview jumps to that line in the editor.
- **Find and replace** (Ctrl+F / Ctrl+H) and word count.

---

## 6. Reading view (sidebar layout)

### 6.1 URLs
| URL | Shows |
|---|---|
| `docs.mintbig.com/{client}` | Client home: projects (team, or a client with access to more than one project) |
| `docs.mintbig.com/{client}/{project}` | Project home: overview + sidebar |
| `docs.mintbig.com/{client}/{project}/{doc}` | **Latest published version** of the document |
| `docs.mintbig.com/{client}/{project}/{doc}/v1.1` | A specific version |
| `docs.mintbig.com/{client}/{project}/{doc}/diff/v1.0...v1.2` | Diff between two versions |

Example: `docs.mintbig.com/acme/payment-portal/initial-requirements/v1.1`

### 6.2 Layout
```
┌───────────────────────────────────────────────────────────────────────────┐
│ Acme Corp / Payment Portal                         [Copy link] [Notes 3]  │
├──────────────────────────┬────────────────────────────────┬───────────────┤
│ ▾ Requirements           │ Initial requirements    v1.2 ▾ │ On this page  │
│   ▾ Initial requirements │ Updated 2026-12-18 · Change:   │  Overview     │
│       • v1.2 (latest)    │ "Added refund flow"            │  Payment flow │
│       • v1.1             │ ────────────────────────────── │  Refunds      │
│       • v1.0             │ # Overview                     │  Open issues  │
│   ▸ Payments API reqs    │ ...                            │               │
│ ▸ Design                 │                                │               │
│ ▸ Meeting notes          │                                │               │
└──────────────────────────┴────────────────────────────────┴───────────────┘
```
- **Left sidebar**: Section → Document → Versions (three levels).
  - Clicking a section folds it open or closed.
  - Clicking a document opens its **latest** version and lists the versions below it.
  - Clicking a version opens that version.
  - The current page is highlighted; folding state is remembered in `localStorage`.
  - **Search box** at the top of the sidebar (titles; full-text search later).
- **Top bar**: breadcrumb, version switcher (`v1.2 ▾`), *Compare with…*, copy buttons, notes toggle.
- **Old versions** show a banner: *"You're viewing v1.0. The latest is v1.2 → View latest · Compare"*.
- **Right side**: "On this page" (headings of the document); on narrow screens it becomes the notes panel.
- **Mobile**: the sidebar becomes a slide-out menu; the table of contents goes into a dropdown.
- **What each person sees in the sidebar:**
  - Team: everything, including documents that are only drafts (marked **Draft**).
  - Clients: only the **published** documents and versions their share covers. Older versions are listed only if `can_view_history` is on.

---

## 7. Sharing

### 7.1 Internal (team)
- Project membership (editor/viewer), see §3.2.

### 7.2 Clients (no login)
Sharing is now **per project** (optionally limited to chosen documents), because clients move between the documents in the sidebar.

1. Project → **Share with client** → choose from the client's **contacts** (or type a new email) → options → send.
2. Django creates a `ClientShare` (project, contact email, optional document list, options) with a **random token** and stores only `sha256(token)`.
3. Email: *"Chirag shared Payment Portal (Acme Corp) with you"* → `https://docs.mintbig.com/s/<token>`.
4. Opening `/s/<token>`:
   - Django checks the token (and the email code, if required),
   - sets a **signed, `HttpOnly` client cookie** tied to that share (expires when the share does),
   - **redirects to the readable URL** `/{client}/{project}` (or the shared document).
5. The client then moves around the readable URLs normally. Every request checks the cookie against the share's project and document list.
6. Notes are saved under the share's contact email.

**Share options:** expiry (default 30 days), *documents* (all published / chosen ones), *can view version history*, *can see other clients' notes* (default off), *require email verification*.

| Client can | Client cannot |
|---|---|
| Read published documents in the shared project | See drafts, other projects or other clients |
| Switch versions (if history is allowed) | Edit any document |
| Add general or inline notes, reply in their threads | See team-only notes, or other clients' notes unless allowed |
| Copy Markdown, copy links, download `.md` | Change sections, order or settings |

### 7.3 Token security
- Tokens: `secrets.token_urlsafe(32)`, only the hash stored, they expire, can be revoked, and re-sending replaces them.
- The client cookie is signed, tied to the share, and checked again on every request (so revoking takes effect immediately).
- Optional email verification with a 6-digit code (valid 10 min).
- Invalid, expired and revoked tokens all show the same "link not valid" page.
- Reader and client API responses send `noindex`; `/s/*` sends `Referrer-Policy: no-referrer`.

---

## 8. Notes, replies and versions

- **General** notes (whole document) and **inline** notes (a text selection; anchored by heading slug + quoted text + the text around it).
- **Visibility**: `client` (team + that client) or `internal` (team only).
- **Threads**: replies; status `open` → `resolved` / `wont_fix` / `outdated`; can be reopened.
- **Resolved in v1.2**: resolving can link the version that dealt with it.
- **After a new version is published**: open inline notes are re-matched to the new version by their quoted text; no match → `outdated (v1.1)`, still visible.
- **Inbox** on the dashboard: notes across my projects, filterable by client / project / document / status / unread.
- **Note counts** next to documents in the sidebar (team: open notes; client: their own threads).

```
Draft ──Publish──▶ v1.0 ──Share project──▶ client adds notes on v1.0
                                             │
                    team replies, edits the draft based on the notes
                                             │
Draft ──Publish (minor)──▶ v1.1  "Addressed pricing comments"
                            ├─ notes resolved with "Resolved in v1.1"
                            ├─ open inline notes re-matched / outdated
                            └─ optional email: "v1.1 is available"
```

---

## 9. Django project layout

```
backend/
  config/                 settings (base/dev/prod), urls
  apps/
    accounts/             User, Invite, roles, sign-in/invite/reset
    clients/              Client, ClientContact, Project, ProjectMember, Section
    documents/            Document, DocumentVersion, DocumentAsset, SlugRedirect
    sharing/              ClientShare, EmailVerification, client cookie auth
    notes/                Note, NoteRead, re-matching notes to new versions
    media/                Cloudinary signing, importing external images, .md upload
    notifications/        email templates, background jobs
frontend/
  src/
    api/                  API client, TanStack Query hooks
    layouts/              AppLayout (team), ReaderLayout (sidebar + table of contents)
    pages/
      app/                Dashboard, Clients, Projects, Editor, Team, Inbox
      reader/             ClientHome, ProjectHome, DocView, VersionView, DiffView
      auth/               Login, Invite, Reset, ShareLanding
    components/           MarkdownEditor (paste handlers), MarkdownView, Sidebar,
                          Toc, VersionSwitcher, NotesPanel, ShareDialog, CopyButton
    lib/markdown.ts       one shared remark/rehype setup
    lib/paste.ts          turndown setup, finding images, image import
```

---

## 10. Data model (Django models)

```python
class User(AbstractUser):             # sign in with email
    email = EmailField(unique=True)
    role = CharField(["admin", "member", "viewer"])
    must_change_password = BooleanField(default=False)

class Invite(Model):
    email, role, token_hash(unique), invited_by=FK(User),
    projects = M2M(Project, blank=True),
    expires_at, accepted_at, revoked_at

class Client(Model):
    name = CharField(max_length=120)
    slug = SlugField(unique=True)            # reserved words blocked
    logo_url = URLField(blank=True)
    notes = TextField(blank=True)
    archived_at = DateTimeField(null=True)

class ClientContact(Model):
    client = FK(Client); name = CharField(blank=True); email = EmailField()
    unique_together = (client, email)

class Project(Model):
    client = FK(Client)
    name = CharField(max_length=120)
    slug = SlugField()                        # unique_together (client, slug)
    description = TextField(blank=True)
    status = CharField(["active", "archived"])

class ProjectMember(Model):
    project = FK(Project); user = FK(User)
    role = CharField(["editor", "viewer"])

class Section(Model):
    project = FK(Project)
    name = CharField(max_length=120)
    slug = SlugField()                        # unique_together (project, slug)
    order = PositiveIntegerField()

class Document(Model):
    project = FK(Project)
    section = FK(Section, null=True)          # null = project root
    owner = FK(User)
    title = CharField(max_length=200)
    slug = SlugField()                        # unique_together (project, slug)
    order = PositiveIntegerField()
    draft_content = TextField()               # ≤ 1 MB
    status = CharField(["draft", "published", "archived"])
    latest_version = FK("DocumentVersion", null=True)
    created_at / updated_at / deleted_at

class DocumentVersion(Model):                 # rows never change
    document = FK(Document)
    seq = PositiveIntegerField()              # 1, 2, 3… for ordering; unique (document, seq)
    major = PositiveIntegerField()
    minor = PositiveIntegerField()            # unique (document, major, minor)
    title = CharField(); content = TextField()
    change_note = TextField(blank=True)
    restored_from = FK("self", null=True)
    published_by = FK(User); created_at
    # label property → f"v{major}.{minor}"

class DocumentAsset(Model):
    document = FK(Document); public_id; url; bytes; width; height; format
    source_url = URLField(blank=True)         # set when imported from an outside URL
    sha256 = CharField(db_index=True)         # skip re-uploading the same image within a project
    original_name = CharField(blank=True)     # e.g. "login-screen.png", for matching image slots
    uploaded_by = FK(User)

class SlugRedirect(Model):                    # old path → current object
    old_path = CharField(unique=True)         # e.g. "acme/payment-portal/reqs"
    content_type / object_id                  # Client, Project or Document
    created_at

class ClientShare(Model):
    project = FK(Project)
    contact = FK(ClientContact)
    documents = M2M(Document, blank=True)     # empty = all published docs in the project
    token_hash = CharField(unique=True)
    can_view_history = BooleanField(default=False)
    can_see_others_notes = BooleanField(default=False)
    require_email_verify = BooleanField(default=False)
    verified_at / expires_at / revoked_at / last_opened_at
    created_by = FK(User)

class Note(Model):
    document = FK(Document); version = FK(DocumentVersion)
    parent = FK("self", null=True)
    author_user = FK(User, null=True); author_share = FK(ClientShare, null=True)
    visibility = CharField(["client", "internal"])
    body = TextField()                        # ≤ 5,000 chars
    anchor_block / anchor_quote / anchor_prefix / anchor_suffix
    status = CharField(["open", "resolved", "wont_fix", "outdated"])
    resolved_in = FK(DocumentVersion, null=True, related_name="+")
    created_at / edited_at / deleted_at

class NoteRead(Model):
    note = FK(Note); user = FK(User); read_at
```

Publishing runs in `transaction.atomic()` with `select_for_update()` on the document. It works out the next `seq` and `major.minor`, creates the version, and updates `latest_version`.

---

## 11. Permissions (DRF)

| Permission | Rule |
|---|---|
| `IsAdmin` | `user.role == "admin"` |
| `CanViewProject` | admin, or a `ProjectMember` |
| `CanEditProject` | admin, or `ProjectMember(role="editor")` and user role ≠ viewer |
| `ClientShareAuth` | valid client cookie → share active (not expired or revoked, verified if required) → request is for the share's project and allowed documents, published versions only |

Reader endpoints accept **either** a team session (with `CanViewProject`) **or** `ClientShareAuth`. Nothing is ever looked up by id alone.

---

## 12. Routes

### React
| Route | Access | Purpose |
|---|---|---|
| `/login`, `/invite/:token`, `/reset/:uid/:token` | Public / token | Sign-in, accepting an invite, password reset |
| `/s/:token` | Client token | Checks the token → sets the client cookie → redirects to the reader |
| `/app` | Team | Dashboard: my clients and projects, recent documents, notes inbox |
| `/app/clients`, `/app/clients/:clientSlug` | Team | Clients, contacts, projects |
| `/app/:clientSlug/:projectSlug` | Team | Project admin: sections, documents, members, shares |
| `/app/:clientSlug/:projectSlug/:docSlug/edit` | Editor | Editor, preview, publish, versions, notes |
| `/app/team` | Admin | Users, roles, invites |
| `/:clientSlug` | Team / client | Client home |
| `/:clientSlug/:projectSlug` | Team / client | Project home + sidebar |
| `/:clientSlug/:projectSlug/:docSlug` | Team / client | Latest version |
| `/:clientSlug/:projectSlug/:docSlug/v:major.:minor` | Team / client | Specific version |
| `/:clientSlug/:projectSlug/:docSlug/diff/:a...:b` | Team / client* | Diff (*if history is allowed) |

All team pages live under `/app`, so the reader URLs at the root stay clean.

### API (Django, `/api/…`)
```
auth/        login, logout, me, password/change, password/reset, invite/<token>
users/       list, update role, disable                             [admin]
invites/     list, create, resend, revoke                           [admin]
clients/     CRUD, /<slug>/contacts CRUD
projects/    CRUD (under a client), /members, /sections (CRUD + reorder), /shares (create, resend, revoke)
documents/   CRUD, /reorder, /move, /publish {bump: minor|major, change_note}, /versions, /restore, /diff
uploads/     sign, markdown (.md upload), import-external {urls[]}
inbox/       notes across my projects, mark read
reader/      tree/<client>/<project>        → sidebar tree (filtered for the person viewing)
             doc/<client>/<project>/<doc>[?v=1.1]
             notes/<doc> (list, create, reply)
             resolve-path/<path>            → 301 target if it's an old slug
s/<token>    check the token, set the client cookie, return the redirect URL; /verify for the email code
```

---

## 13. Emails

| Trigger | To | Content |
|---|---|---|
| Invite / password reset | Team user | Link |
| Project shared / re-sent | Client contact | Client + project name, message, private link, expiry |
| New version published | Clients with an active share on that document (optional) | "Initial requirements v1.1 is available" + change note + link |
| Team reply to a client note | That client | Reply + link to the thread |
| Client note or reply | Project editors (right away or a daily summary) | Text + link |
| Email verification | Client | 6-digit code |

---

## 14. Validation and security checklist
- Client, project, section and document slugs: `^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$`; client slug not in the reserved list.
- Title 1–200 chars; document ≤ 1 MB; note ≤ 5,000 chars; `.md` uploads ≤ 1 MB; images ≤ 10 MB.
- Markdown never renders raw HTML; it is sanitized in React and on the server; only `https:`/`mailto:` links and `https:` images.
- Pasted HTML is always converted to Markdown with turndown, never inserted as HTML.
- External image import: fetched **on the server** by a background job; `https` only; private and local network addresses blocked; image types only; size and time limits.
- Session cookies and client cookies: `Secure`, `HttpOnly`, `SameSite=Lax`; CSRF on state-changing requests.
- Tokens hashed, expiring, revocable; the same error page for every invalid state.
- Rate limits: sign-in, invites, `/s/*`, note posting, external image import.

---

## 15. Tests (pytest + pytest-django; Vitest for React)
- **Organisation:** slugs unique within their parent; reserved words refused; a slug change creates a 301 redirect.
- **Versions:** first publish = v1.0; minor → v1.1; major → v2.0; two publishes at once don't take the same number; restore + publish → the next version.
- **Reader:** the sidebar tree for a client contains only shared, published documents (and versions only if history is allowed); the team tree includes drafts.
- **Paste:** HTML from Google Docs, Notion or Word becomes the expected Markdown (snapshot tests); external images are found and imported; Ctrl+Shift+V pastes plain text.
- **Automatic upload:** a pasted screenshot inserts a placeholder, then the Cloudinary link; a failed upload shows Retry and leaves no broken link; placeholders are never autosaved; pasting the same image twice reuses the existing link; base64 images are uploaded and replaced.
- **Image slots:** relative, local and Obsidian-style paths become slots; filling a slot replaces every occurrence of that path; dropping several files matches them by file name; publishing with empty slots shows a warning.
- **Sanitizing:** `<script>`, `onerror=`, `javascript:` and raw HTML are removed.
- **Client access:** the token sets the cookie and redirects; revoking blocks the next request; no access to other projects, drafts or internal notes.
- **Permissions:** a viewer can't publish; a non-member can't see a project.
- **Re-matching notes:** inline notes re-attach or become `outdated`.

---

## 16. Build order
1. **Setup:** Django + React (Vite), Docker Compose for local development, settings split (dev/prod), `passenger_wsgi.py`, WhiteNoise, `run_jobs` command; first deploy to `docs.mintbig.com` on cPanel (subdomain, AutoSSL, Setup Python App, database, cron).
2. **Accounts:** email User model, sign-in, password reset, roles, invites, Team page.
3. **Organisation:** Client, contacts, Project, members, Section; `/app` screens to manage them.
4. **Documents:** editor + preview, save draft, publish (minor/major), versions, restore, diff, slug redirects.
5. **Paste and images:** Cloudinary signing, automatic upload on paste or drop (placeholders, progress, retry, no duplicates), image slots + "Missing images" panel, turndown conversion, external and base64 image import, `.md` + images upload, image tools, editor toolbar and shortcuts.
6. **Reader:** sidebar tree, readable URLs, version switcher, table of contents, copy buttons, mobile layout.
7. **Client sharing:** ClientShare, tokens, emails, client cookie, permission checks.
8. **Notes:** general + inline, threads, internal vs client, inbox, sidebar counts.
9. **Version cycle:** resolved in vX.Y, re-matching notes, new-version email.
10. **Extras:** email verification, daily summary, PDF export, full-text search, project templates, 2FA.

---

## 17. Open decisions
1. **Email provider:** Resend (recommended, better delivery) or the cPanel mailbox `docs@mintbig.com` over SMTP (free)?
2. **Forwarded client links:** is the link alone enough, or should email verification be on by default?
3. **Clients seeing each other's notes:** hidden by default (current spec) or visible?
4. **Sharing scope default:** whole project (current spec) or only the chosen documents?
5. **Version bump default:** always minor unless changed (current spec), or ask every time?
6. **cPanel check:** does your plan have *Setup Python App* (Python 3.11+), SSH/Terminal, PostgreSQL, and cron? (§2.2)
7. **Database:** cPanel PostgreSQL (preferred), cPanel MySQL, or external Supabase Postgres?
