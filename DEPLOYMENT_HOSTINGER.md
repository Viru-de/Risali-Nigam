# Klyia Scan & Connect — Hostinger Deployment & Operations Guide

Developed by **Klyia Technology**.

---

## 1. MySQL 8 Database Setup (Hostinger hPanel)

1. Log in to **Hostinger hPanel** → **Databases** → **Management**.
2. Create a new **MySQL 8** database (for example, `u123456_klyia_scan`) and a MySQL user with full privileges on that database.
3. Open **phpMyAdmin** for the new database (or connect via SSH `mysql -u <user> -p <database>`).
4. Import `/database/schema.sql` directly for new installations.
   - All tables use `InnoDB`, `utf8mb4_unicode_ci`, foreign keys, unique constraints, and `CREATE TABLE IF NOT EXISTS`.
   - For incremental updates on an existing production database, apply files inside `/database/migrations/` in numeric order (`001_initial_schema.sql`, `002_indexes_and_constraints.sql`, `003_nagar_nigam_and_offer_updates.sql`, `004_candidate_political_party.sql`).
   - **Important:** Never drop tables or run `TRUNCATE` on production deployments.

---

## 2. Where to Enter Environment Variables in Hostinger hPanel

All private configuration is read strictly from `process.env` on the Node.js server (loaded via `dotenv` for local development and injected via Hostinger hPanel in production). Never expose database credentials, `ADMIN_PASSWORD`, or `SESSION_SECRET` in frontend `VITE_*` variables, and never commit `.env` to Git (`.env` is listed in `.gitignore`).

### Step-by-Step in Hostinger hPanel

1. Log in to **Hostinger hPanel** → **Websites** → click **Manage** on your domain/app.
2. First, retrieve your MySQL values from **Databases → Management**:
   - Note the exact **MySQL Database** (`DB_NAME`), **MySQL Username** (`DB_USER`), and the **Password** you set when creating the database (`DB_PASSWORD`).
   - Use **`DB_HOST=127.0.0.1`** and **`DB_PORT=3306`** for local Hostinger Node.js → MySQL connections.
3. Next, open your Node.js app configuration: **Advanced → Node.js** (or **Deployments → Settings → Environment Variables** in Hostinger Node.js Web App hosting).
4. Click **Add Variable** / **Environment Variables** and enter each key/value pair below:

| Variable | Where to Get Value / Example | Required | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | `production` | Yes | Serves compiled `dist/` static build from Express |
| `PORT` | Assigned automatically by Hostinger (leave Hostinger default if pre-set, or `3000`) | Auto | App reads `process.env.PORT` with fallback `3000` locally |
| `APP_URL` | `https://scan.klyiatechnology.com` | Yes | Your live HTTPS domain without trailing slash |
| `PUBLIC_BASE_URL` | `https://scan.klyiatechnology.com` | Yes | Base URL embedded inside generated candidate QR codes |
| `DB_HOST` | `127.0.0.1` | Yes | Hostinger MySQL local TCP host |
| `DB_PORT` | `3306` | Yes | Default Hostinger MySQL 8 port |
| `DB_USER` | e.g. `u123456_klyia_user` | Yes | From **hPanel → Databases → Management** |
| `DB_PASSWORD` | Your strong MySQL password | Yes | Secret — never commit or share |
| `DB_NAME` | e.g. `u123456_klyia_scan` | Yes | From **hPanel → Databases → Management** |
| `ADMIN_EMAIL` | e.g. `admin@klyiatechnology.com` | Yes | Private Super Admin login email |
| `ADMIN_PASSWORD` | Strong unique admin password | Yes | Secret — verified server-side only |
| `SESSION_SECRET` | 64-char hex string from `openssl rand -hex 32` | Recommended | Keeps admin sessions valid across Node restarts; falls back to an in-memory 256-bit key if omitted |
| `ADMIN_SESSION_TTL_HOURS` | `12` | Optional | Admin session lifetime in hours (`1`–`72`, default `12`) |
| `TRUST_PROXY` | `1` | Yes | Trusts 1 Hostinger reverse-proxy hop for rate limiting & `req.ip` |
| `UPLOAD_DIR` | `uploads` | Yes | Persistent directory for uploaded candidate photos & MP4 videos |

5. Save your environment variables in Hostinger and restart the Node.js application.
6. **Zero Paid APIs Required:** Klyia Scan & Connect does **not** require Gemini API, OpenAI API, SMS, OTP, or any paid external APIs.

### Local Development `.env` Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Fill in your local MySQL credentials (`DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`) or leave `DB_USER` and `DB_NAME` blank to use the local embedded SQLite fallback during development.
3. Existing `.env` files are never overwritten or committed (`.env` and `.env.*` are ignored in `.gitignore`).

> **Note:** Keep `uploads/` outside `dist/` and persisted across deployments so uploaded candidate photos and MP4 videos remain intact.

---

## 3. Build, Verify DB Connection & Start on Hostinger

1. Install dependencies:
   ```bash
   npm install
   ```
2. Build the React frontend:
   ```bash
   npm run build
   ```
3. Run the non-destructive database connection test (verifies MySQL `127.0.0.1:3306` connectivity without altering any records):
   ```bash
   npm run db:check
   ```
4. Start the production Express server:
   ```bash
   npm start
   ```
   - `npm start` executes `node server.ts` (Node.js 22+ runs TypeScript directly; if your Hostinger plan uses Node 20, run `npx tsx server.ts` as the startup command).
5. Point your Hostinger domain/subdomain (`scan.klyiatechnology.com`) with SSL enabled to the Hostinger-assigned application port (`process.env.PORT`).
6. Verify live server & database health in a browser or via `curl`:
   ```bash
   curl -sS https://scan.klyiatechnology.com/api/health
   ```
   (Both `GET /api/health` and `GET /health` return HTTP `200` with `{"status":"ok","database":{"connected":true,"dialect":"mysql",...}}` when healthy.)

---

## 4. Super Admin Account & Session Security

- **Recommended Production Auth:** Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in Hostinger Node.js Environment Variables. The server verifies credentials against those values on the server and automatically syncs the `admin_users` record without resetting existing data.
- **Session Signing:** Set a 64-character random `SESSION_SECRET` (`openssl rand -hex 32`) in Hostinger Environment Variables so HMAC-SHA256 admin tokens remain valid across server restarts. Token lifetimes default to 12 hours (`ADMIN_SESSION_TTL_HOURS=12`).
- **First-Run Fallback:** If `ADMIN_PASSWORD` is unset when `admin_users` is empty, visiting `/` shows a one-time **Create Super Admin Account** setup screen, which locks immediately after the first Super Admin is created.

---

## 5. End-to-End Testing Checklist

1. **Admin Login:** Open `/` and sign in as Super Admin (verify invalid passwords are rejected and rate-limited).
2. **Candidate Creation & Media Upload:** Create Candidate 1 with Nagar Nigam Name, Ward Number, Candidate Name, Candidate Photo, optional Candidate Mobile Number, Hindi/English bio, and <= 60s MP4 video. Verify > 60s videos are rejected.
3. **Permanent QR Code & A4 Poster Print:** Open **QR Code Management** or **Candidate Profiles**, click **Print Candidate Poster**, and confirm the A4 civic-election poster renders Nagar Nigam Name, prominent Ward Number, photo, candidate name, description, mobile number, `"SCAN HERE"` QR block, and small bottom attribution while hiding dashboard chrome on print.
4. **Visitor Scanner Sequence, Autoplay & Online Profile (`/p/<slug>`):** Verify the public page loads with:
   1. Small top `"Software Provided by Klyia Technology"` branding outside the candidate content with clickable `https://klyiatechnology.com` and `tel:+918296887643`
   2. Immediate Candidate Identity (Candidate photograph, Nagar Nigam Name, prominent Ward Number, Candidate Name)
   3. Automatic introduction video playback with sound ON at 100% volume (`autoPlay`, `muted={false}`, `playsInline`, max 60s), falling back to a prominent **"Play Video with Sound"** button when browser policy blocks unmuted autoplay
   4. Prominent **"View Full Online Profile"** button opening the complete online profile on the same permanent URL (`/p/<slug>?view=profile`) showing photo, Nagar Nigam Name, Ward Number, Candidate Name, full short description, clickable public mobile number (if provided), introduction video, all active shop/merchant offers, and Claim Coupon buttons
5. **Offer Candidate Attachment & Authorization:** In **Merchant & Shop Offers**, use **Attach Candidate / Select Candidate** (showing Candidate Name, Ward Number, and Nagar Nigam Name) and confirm the merchant authorization & terms checkbox. Reload `/p/<slug>` without regenerating the QR and confirm the offer appears immediately.
6. **Coupon Claim, Print Coupon & Duplicate Prevention:** Submit a valid 10-digit Indian mobile number with Privacy Consent checked. Confirm unique coupon code (`KLY-W...`) is issued without OTP, click **Print Coupon** to verify the bordered paper coupon prints cleanly without creating a new code, and re-submit the same mobile number to confirm the existing coupon is returned.
7. **Redemption:** In **Coupon Redemption**, look up the coupon code and mark it as **Redeemed**. Verify double-redemption is blocked.
8. **Multi-Candidate Isolation:** Create Candidate 2 with a distinct Nagar Nigam Name and Ward Number plus a separate offer. Verify zero cross-candidate data mixing on `/p/<slug>` and isolated metrics in **Candidate-Wise Reports**.
9. **IST Expiry Check:** Set a candidate campaign end date to a past date and confirm `/p/<slug>` displays `"No More Campaign – This Campaign Has Ended."` with zero active coupons while Admin reports retain all historical records.
