![NanoDrive dashboard showing folders and files in the dark workspace](docs/screenshots/workspace.jpg)

<h1 align="center">NanoDrive</h1>

<p align="center">
  <b>All your free cloud storage, in one drive.</b><br />
  Connect several Google Drive accounts and S3 buckets, then use them as one self-hosted file manager.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-4f46e5" /></a>
  <img alt="Node.js 20+" src="https://img.shields.io/badge/node-20%2B-339933?logo=node.js&logoColor=white" />
  <img alt="PostgreSQL 16+" src="https://img.shields.io/badge/PostgreSQL-16%2B-4169E1?logo=postgresql&logoColor=white" />
  <img alt="Docker ready" src="https://img.shields.io/badge/docker-ready-2496ED?logo=docker&logoColor=white" />
</p>


---

## Why NanoDrive?

Every Google account comes with 15 GB of free storage. If you have a few accounts, you have plenty of space, but it's split up, and one account always fills up first.

For example, four Google accounts with 15 GB each can provide up to 60 GB of combined capacity. Actual available space depends on each account's quota and existing usage. Google Drive quota is shared with Gmail and Google Photos.

![Diagram showing four Google Drive accounts contributing up to 60 GB to NanoDrive](docs/diagrams/storage-pool.svg)

NanoDrive joins them together. Connect your Google Drive accounts (and any S3-compatible bucket), and you get:

- 📦 **One storage pool.** See the combined quota of every connected account on one dashboard.
- 🧭 **Uploads that pick the right account.** Each file goes to an account that has enough room. You choose the rule: most free space, round-robin, or your own priority order.
- 🗂️ **A normal file manager.** Folders, search, list and grid views, previews, rename, move, and bulk actions.
- 🔗 **Sharing that works.** Public links with a built-in viewer, embeds, and invites for files and folders.
- 🔌 **An upload API.** Send files from scripts or CI with an API key.
- 🏠 **Your own server.** Files stream straight through your backend to your storage. Nothing is written to the server's disk.


## Screenshots

These screenshots show the application with sample accounts, files, and storage values.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/upload.jpg" alt="Upload dialog with file and folder selection" /><br /><sub>Upload files or folders and choose a destination.</sub></td>
    <td width="50%"><img src="docs/screenshots/storage.jpg" alt="Quota tracker with storage totals and upload routing" /><br /><sub>Track connected storage and configure upload routing.</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/mobile-workspace.jpg" alt="NanoDrive workspace on a phone" width="300" /><br /><sub>The workspace adapts to smaller screens.</sub></p>

## Features

**Storage**
- Google Drive and S3-compatible storage in one dashboard. S3 works with AWS S3, Cloudflare R2, MinIO, Wasabi, Backblaze B2, or any custom endpoint.
- Combined quota summary plus a per-account Quota Tracker.
- Upload routing policies: *most available*, *round-robin*, or *priority order*.
- Google Drive uploads land in a root folder called `nanodrive`. A manual **Sync Drive** button brings changes you made in Google Drive back into NanoDrive.

**Files**
- Upload files or entire folders (via **Choose Folder** or drag-and-drop) while keeping their nested subfolder structure, with a cancellable progress panel in the bottom-right corner.
- Nested folders with custom colours and icons (stored in PostgreSQL and mirrored inside Google Drive's `nanodrive` folder when connected).
- Header search with filters for type, account, size, and date.
- **Starred**, **Recent**, **Archived**, and **Recycle Bin** views.
- Preview images, videos, PDFs, and Office files. Download, rename, move, archive, and delete.

**Sharing and teamwork**
- Public share links with a viewer and an embed mode.
- Invite people to a file or folder as a viewer or editor.
- Activity log.

**For developers**
- An external upload API at `POST /api/v1/uploads` with API keys. Keys are shown once, stored hashed, track when they were last used, and can be revoked.
- In-app API docs with cURL and JavaScript examples.

**Accounts and admin**
- Email/password sign-up (optional reCAPTCHA) or **Continue with Google**, which connects your first Drive automatically.
- Google OAuth credentials can be set in **Settings**. No `.env` editing needed.
- One-click updates from Settings (for PM2 setups). Database file backup/restore in Settings is for SQLite only (`501` on PostgreSQL; use `pg_dump` and `pg_restore` for PostgreSQL backups).
- The first account is the **admin**. Only the admin sees and can use Google credentials, updates, and backup/restore. Set `ALLOW_REGISTRATION=false` to stop new sign-ups, and change roles with `npm run user:set-role -- <email> <admin|user>`. On an existing install, the oldest account becomes the admin when you update.

## Upgrading from MySQL

This version uses PostgreSQL and starts with an empty PostgreSQL database. The old MySQL volume is not imported automatically. Keep a verified MySQL backup and your original `TOKEN_ENCRYPTION_KEY` and `JWT_ACCESS_SECRET`. Moving existing data requires a separate migration that preserves IDs, relationships, encrypted credentials and timestamps. The previous MySQL migrations remain under `backend/prisma/mysql-legacy/` for reference. Do not point the PostgreSQL application at the old MySQL database.

## Quick start

Pick the option that suits you. Docker is the easiest.

### Option A: Docker (recommended)

You only need Docker. PostgreSQL is included.

```bash
git clone https://github.com/Surya-palanisamy/Nanodrive.git
cd Nanodrive
cp .env.docker.example .env      # Windows PowerShell: Copy-Item .env.docker.example .env
# Edit .env and set unique POSTGRES_PASSWORD, JWT_ACCESS_SECRET,
# and TOKEN_ENCRYPTION_KEY before starting. For example, run openssl rand -hex 32
# separately for each secret and paste each result into .env.
# Use URL-safe letters and numbers for POSTGRES_PASSWORD.
docker compose up -d --build
```

Then open **http://localhost:5173** and create an account. 🎉

What happens behind the scenes:
- The backend applies pending database migrations on startup. The named `postgres_data` volume persists across container restarts and `docker compose down`. Back up your database before updating.
- If `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` are real values, the Google config is saved automatically. If they are blank, the app still starts and you can add them later in **Settings → Google Credentials**.

| Service  | URL                                            |
| -------- | ---------------------------------------------- |
| Frontend | http://localhost:5173                          |
| Backend  | http://localhost:4000                          |
| PostgreSQL | internal to the Docker network (not published) |

By default the frontend and backend ports only listen on `127.0.0.1`, so other machines on your network can't reach them. To expose them directly, set `BIND_ADDRESS=0.0.0.0` in `.env`. On a server, prefer keeping the default and putting an HTTPS reverse proxy in front.

<details>
<summary><b>Useful Docker commands</b></summary>

```bash
docker compose ps                   # check service health
docker compose logs -f backend      # backend logs (also: frontend, postgres)
docker compose up -d --build        # rebuild and restart after updating the code or build variables
docker compose exec backend npm run seed:google-config   # re-save Google OAuth config from .env
docker compose exec backend npm run drive:revoke-public -- --dry-run   # list Drive files older versions made publicly editable
docker compose exec backend npm run drive:revoke-public  # remove that public edit access (add -- --all to also remove view-only public links)
docker compose down                 # stop
docker compose down -v              # permanently delete the database volume and its data
docker compose exec backend npm run user:set-role -- you@example.com admin   # make an account the admin
```

</details>

### Deploy the backend on Render

The root `Dockerfile` builds the backend from the repository root. Create a Render web service using Docker with the root directory left blank and Dockerfile path `./Dockerfile`. Set `DATABASE_URL` to your Render PostgreSQL connection string, `FRONTEND_URL` to your frontend origin, and set `JWT_ACCESS_SECRET` and `TOKEN_ENCRYPTION_KEY` to different long random values. Set the health check path to `/health`. Render's `PORT` is used automatically when `APP_PORT` is unset. The container applies PostgreSQL migrations before starting.

The frontend still needs to be hosted separately. Build `frontend/` with `VITE_API_URL` set to your backend URL and configure the host to serve `index.html` for client-side routes. Rebuild the frontend when `VITE_API_URL` changes. Set Google OAuth origins and callback URLs to match the deployed frontend and backend.

### Option B: Run locally (for development)

You need **Node.js 20+**, **npm**, and **PostgreSQL 16+** running on your machine.

**1. Run the setup script.** It writes `backend/.env` and `frontend/.env` with secure random keys, installs dependencies, and generates the Prisma client.

```bash
# Linux / macOS
bash ./setup.sh
```

```powershell
# Windows (PowerShell, from the project folder)
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

Enter your PostgreSQL URL when asked (default `postgresql://postgres:postgres@localhost:5432/nanodrive`). You can leave the Google credentials empty for now.

**2. Create the tables and start both apps** in two terminals:

```bash
cd backend
npm run prisma:migrate
npm run dev          # http://localhost:4000
```

```bash
cd frontend
npm run dev          # http://localhost:5173
```

<details>
<summary><b>Prefer to set things up by hand?</b></summary>

```bash
cd backend && npm install
cd ../frontend && npm install
createdb -U postgres nanodrive
```

Create `backend/.env`:

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/nanodrive"
APP_PORT=4000
FRONTEND_URL="http://localhost:5173"
JWT_ACCESS_SECRET="change-this-jwt-secret-at-least-32-chars"
TOKEN_ENCRYPTION_KEY="change-this-encryption-key-32bytes!"
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=30
MAX_UPLOAD_BYTES=5368709120
RECAPTCHA_SECRET_KEY=""

# Only read by `npm run seed:google-config`, which stores them encrypted in the database.
GOOGLE_CLIENT_ID=""
GOOGLE_CLIENT_SECRET=""
GOOGLE_REDIRECT_URI="http://localhost:4000/connected-accounts/google/callback"
```

Create `frontend/.env`:

```env
VITE_API_URL=http://localhost:4000
VITE_RECAPTCHA_SITE_KEY=
```

Then run `npm run prisma:migrate` in `backend/` and start both dev servers as shown above.

</details>

### Your first five minutes

1. Open http://localhost:5173 and **register**, or use **Continue with Google** (this connects your first Drive automatically).
2. Go to **Settings → Connect Drive** to add more Google accounts, or **Connect S3** to add a bucket.
3. Open **Quota Tracker** to see your combined storage and choose an upload routing mode.
4. Go to **All Files**, create a folder, and upload something. Watch the progress panel in the corner.
5. Right-click the file and choose **Share Link**, then open the link in a private window.

## Connecting Google Drive

Google sign-in and Drive access need a free OAuth client from **Google Cloud Console** (not Google Search Console). It takes about 10 minutes, once.

<details>
<summary><b>Step-by-step Google Cloud setup</b></summary>

1. **Create or pick a project** at https://console.cloud.google.com/. The OAuth client and the Drive API must be in the same project.
2. **Enable the Google Drive API**: *APIs & Services → Library → Google Drive API → Enable*. It can take a few minutes to take effect.
3. **Configure the OAuth consent screen**: *APIs & Services → OAuth consent screen*.
   - User type: **External**. Fill in the app name, support email, and developer contact email.
   - Add these scopes:
     ```txt
     https://www.googleapis.com/auth/drive
     https://www.googleapis.com/auth/userinfo.email
     https://www.googleapis.com/auth/userinfo.profile
     ```
     Full Drive access is needed so that Google sign-in can connect the first Drive and so that files you add to the `nanodrive` folder by hand can be synced.
   - While the app is in **Testing**, add every Google account you'll use under **Test users**.
4. **Create the OAuth client**: *APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application*.
   - Authorized JavaScript origin: `http://localhost:5173`
   - Authorized redirect URI: `http://localhost:5173/api/connected-accounts/google/callback` (works with the Docker and Vite `/api` proxies), or `http://localhost:4000/connected-accounts/google/callback` when hitting the backend directly. The Docker nginx config also proxies the root path `/connected-accounts/google/callback`; use the exact URI configured in Google Cloud.
   - Copy the **Client ID** and **Client Secret**.
5. **Give the credentials to NanoDrive.** Either way works:
   - **In the app (easiest):** log in, open **Settings → Google Credentials**, paste the Client ID, Client Secret, and Redirect URI, then click **Save Configuration**.
   - **From the command line:** put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in `backend/.env` and run `cd backend && npm run seed:google-config`. With Docker, use `docker compose exec backend npm run seed:google-config`.

Either way, the credentials are encrypted and stored in PostgreSQL as one global config. Google sign-in uses it too.

</details>

## Configuration

<details>
<summary><b>Backend environment variables</b> (<code>backend/.env</code>)</summary>

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. |
| `APP_PORT` | Backend port (default `4000`). |
| `FRONTEND_URL` | The frontend's URL. CORS only allows this origin. |
| `JWT_ACCESS_SECRET` | Secret for signing access tokens. At least 32 characters, random. |
| `TOKEN_ENCRYPTION_KEY` | Key for encrypting Google tokens and S3 credentials. At least 32 characters, random. |
| `ACCESS_TOKEN_TTL_SECONDS` | Access token lifetime (default `900`). |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh token lifetime (default `30`). |
| `MAX_UPLOAD_BYTES` | Largest allowed upload (default 5 GB). |
| `RECAPTCHA_SECRET_KEY` | Optional. Turns on captcha for sign-up, together with the frontend site key. |
| `ALLOW_REGISTRATION` | `true` (default) lets anyone create an account. Set `false` to block new sign-ups, including first-time Google sign-ins. The first account on a fresh install can always be created. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` | Only read by the seed command. The app reads the encrypted copy from the database. |

</details>

<details>
<summary><b>Frontend environment variables</b> (<code>frontend/.env</code>)</summary>

| Variable | What it does |
| --- | --- |
| `VITE_API_URL` | Backend URL. Vite bakes it in at build time, so **rebuild the frontend after changing it**. |
| `VITE_RECAPTCHA_SITE_KEY` | Optional reCAPTCHA site key. Leave it empty to turn captcha off. Also baked in at build time. |

Captcha only turns on when **both** `VITE_RECAPTCHA_SITE_KEY` and `RECAPTCHA_SECRET_KEY` are set.

</details>

## Deploying to a server

<details>
<summary><b>VPS with Docker, step by step</b></summary>

1. **Install Docker** (Ubuntu/Debian):
   ```bash
   sudo apt update
   sudo apt install -y docker.io docker-compose-v2
   sudo systemctl enable --now docker
   ```
2. **Clone and configure:**
   ```bash
   git clone https://github.com/Surya-palanisamy/Nanodrive.git
   cd Nanodrive
   cp .env.docker.example .env
   nano .env
   ```
   - `FRONTEND_URL`: your public frontend URL, e.g. `https://nanodrive.yourdomain.com`
   - **Single-domain reverse proxy** (pointing at `127.0.0.1:5173` — nginx proxies `/api` to the backend):
     - `VITE_API_URL=/api`
     - `GOOGLE_REDIRECT_URI=https://nanodrive.yourdomain.com/connected-accounts/google/callback`
   - **Separate API subdomain** (frontend on `5173`, API on `4000`):
     - `VITE_API_URL=https://api.nanodrive.yourdomain.com`
     - `GOOGLE_REDIRECT_URI=https://api.nanodrive.yourdomain.com/connected-accounts/google/callback`
   - Strong random values for `JWT_ACCESS_SECRET`, `TOKEN_ENCRYPTION_KEY`, and `POSTGRES_PASSWORD`
   - Your `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (or leave blank and set them later in **Settings → Google Credentials**)
3. **Start it:** `docker compose up -d --build`
4. **Update Google Cloud Console:** add your frontend URL under *Authorized JavaScript origins* and your redirect URI under *Authorized redirect URIs*.

Production tips:
- Put the frontend and backend behind an HTTPS reverse proxy running on the host. Ports `4000` and `5173` listen on `127.0.0.1` only by default, so point the proxy at `http://127.0.0.1:5173` and `http://127.0.0.1:4000`. If you can't run a proxy on the host, set `BIND_ADDRESS=0.0.0.0` in `.env`.
- Don't expose the PostgreSQL port to the internet.
- Rebuild the frontend whenever `VITE_API_URL` or `VITE_RECAPTCHA_SITE_KEY` changes.
- Publish the OAuth consent screen when you're ready. Google may ask to verify public apps.

</details>

<details>
<summary><b>Without Docker</b></summary>

```bash
cd backend
npm run build
npm run start:deploy     # = prisma migrate deploy + start the server
```

```bash
cd frontend
npm run build            # serve frontend/dist with any static web server
```

`prisma migrate deploy` never resets data. If Prisma reports migration drift, stop and repair the migration history first. **Never run `prisma migrate reset` in production.**

</details>

<details>
<summary><b>One-click updates (PM2 setups)</b></summary>

On a VPS where the backend runs under PM2, **Settings** has an update button and a live log viewer. When you press it, the backend runs `update.sh` from the project root. If that file doesn't exist, it falls back to `git pull`.

Run these commands from the project root. Back up the database before updating; `git pull --ff-only` will stop rather than overwrite local changes:

```bash
git pull --ff-only origin main
cd backend && npm ci && npx prisma generate && npm run build && npm run db:migrate:deploy
cd ../frontend && npm ci && npm run build
pm2 restart nanodrive-backend
```

</details>

## Upload API

Create a key under **API Keys** in the app, then send files as `multipart/form-data`. Each upload is routed using the same rules as the dashboard.

```bash
curl -X POST "http://localhost:4000/api/v1/uploads" \
  -H "Authorization: Bearer 9d_live_xxx" \
  -F 'filesMeta=[{"fieldName":"file-0","fileName":"hello.txt","mimeType":"text/plain","sizeBytes":"12"}]' \
  -F "file-0=@hello.txt;type=text/plain"
```

`filesMeta` must come **before** the files. It's a JSON array of `{ fieldName, fileName, mimeType, sizeBytes, folderId? }`, and each `fieldName` matches a file field (`file-0`, `file-1`, …).

<details>
<summary><b>Full REST API overview</b></summary>

Authenticated routes expect `Authorization: Bearer <accessToken>`.

```txt
Health        GET  /health

Auth          POST /auth/register · POST /auth/login · POST /auth/refresh · POST /auth/logout · GET /auth/me
              GET  /auth/google/url · GET /auth/google/callback · POST /auth/google/exchange

Accounts      GET  /connected-accounts · DELETE /connected-accounts/:id · POST /connected-accounts/:id/sync-quota
              GET  /connected-accounts/google/connect-url · GET /connected-accounts/google/callback
              POST /connected-accounts/s3

Storage       GET  /storage/summary · GET /storage/breakdown
              GET  /storage/routing-policy · PATCH /storage/routing-policy

Folders       GET  /folders?parentId=<id> · GET /folders?all=1 · GET /folders/recent?limit=4
              POST /folders · PATCH /folders/:id · DELETE /folders/:id

Files         GET  /files · /files?folderId=<id> · /files?q=<search> · /files?starred=1 · /files?recent=1
              GET  /files/:id · GET /files/trash · GET /files/archived
              PATCH /files/:id · PATCH /files/batch · DELETE /files/:id · DELETE /files/batch
              POST /files/batch/archive · POST /files/batch/unarchive
              POST /files/batch/restore · DELETE /files/batch/permanent · POST /files/batch-download
              POST /files/sync-google · GET /files/shared-links
              POST /files/:id/share · DELETE /files/:id/share · POST /files/:id/public-permission
              POST /files/:id/preview-token · GET /files/:id/view-url · GET /files/:id/download
              GET  /files/preview/:token

Uploads       POST /uploads
              POST /uploads/resumable/init · PUT /uploads/resumable/chunk/:id · GET /uploads/resumable/status/:id

Invites       GET /invites · POST /invites · DELETE /invites/:id
API keys      GET /api-keys · POST /api-keys · DELETE /api-keys/:id
Activity      GET /audit-logs
Public files  GET /public/files/:token · GET /public/files/:token/download · GET /public/files/:token/preview
External API  POST /api/v1/uploads   (API key with the files:upload scope)
```

</details>

## Troubleshooting

<details>
<summary><b>"Google Drive API has not been used in project … or it is disabled"</b></summary>

Enable the Google Drive API in the **same** Cloud project as your OAuth client (*APIs & Services → Library*), then wait a few minutes.

</details>

<details>
<summary><b>"Access blocked … Error 403: access_denied"</b></summary>

Your consent screen is in **Testing** mode. Add the Google account under *OAuth consent screen → Test users*.

</details>

<details>
<summary><b>Prisma client generation fails on Windows</b></summary>

A running Node process is locking the file. Stop the backend and frontend dev servers, then run `npx prisma generate` in `backend/`.

</details>

<details>
<summary><b>The frontend still calls the old API URL</b></summary>

Vite bakes `VITE_API_URL` into the build. Rebuild the frontend, or with Docker run `docker compose up -d --build`.

</details>

## Security

- Uploads stream through the backend straight to Google Drive or S3. **Nothing is stored on the server's disk.**
- Google tokens and S3 credentials are encrypted in PostgreSQL. App refresh tokens, API keys, preview tokens, and auth-handoff tokens are stored only as hashes.
- CORS only allows `FRONTEND_URL`.
- Never commit `.env` files or share `TOKEN_ENCRYPTION_KEY`, `JWT_ACCESS_SECRET`, `RECAPTCHA_SECRET_KEY`, OAuth client secrets, or raw share links you want to keep private.

## Project structure

```txt
backend/    Express 5 + TypeScript API, Prisma (PostgreSQL), Google Drive and S3 integrations
frontend/   React 19 + Vite + Material UI + Tailwind CSS 4 app (installable PWA)
docs/       README screenshots and diagrams
```

Build checks: `cd backend && npm run build` and `cd frontend && npm run build`. The frontend combines Material UI components and theming with Tailwind utilities for responsive layouts.



Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) for details.
