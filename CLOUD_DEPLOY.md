# Hosting Loom Agent Harness on Google Cloud

This repository is ready to be deployed as a managed hosting service on **Google Cloud Platform (GCP)** using a single Docker image with per-customer isolation.

Every customer instance gets:
- Its own `ALLOWED_EMAIL` gate (verified on the server at `/api/auth/verify` and every `/api/*` request — no code rebuild per customer).
- Its own isolated `VAULT_ENCRYPTION_KEY` (AES-256-GCM encryption bound to the customer's UID).
- Strict Firestore tenant isolation (`/users/{uid}/**` — one shared Firebase project can safely back all hosted instances).
- Automatic encrypted boot recovery for active Telegram bridges and scheduled cron tasks.

---

## Option 1: Google Compute Engine VM + Coolify (Highest Margin, 24/7 Always-On)

Best for your first **1–25 paying customers** (~$2–$4/customer compute cost on one `e2-standard-2` VM).

1. Create a Google Compute Engine Ubuntu VM (`e2-standard-2`, open ports `80` and `443`).
2. Install **Coolify** (`curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash`).
3. Point a wildcard DNS record (`*.yourdomain.com`) to your VM's static IP.
4. For each paying customer, deploy this repo using `Dockerfile` (or `deploy/gcp/docker-compose.yml`) with:
   - Domain: `https://customer.yourdomain.com`
   - Mounted persistent volume at `/app/data` (`LOOM_DATA_DIR=/app/data`)
   - Environment variables:
     - `NODE_ENV=production`
     - `PORT=8080`
     - `APP_URL=https://customer.yourdomain.com`
     - `ALLOWED_EMAIL=customer@company.com`
     - `VAULT_ENCRYPTION_KEY=<unique 64-char hex secret>`
     - `SCHEDULER_CRON_SECRET=<unique 64-char hex secret>`
     - `TELEGRAM_WEBHOOK_SECRET=<unique 48-char hex secret>`
5. Add `yourdomain.com` (or `customer.yourdomain.com`) to **Firebase Console → Authentication → Settings → Authorized domains**.

Both **Telegram Long Polling / Webhook** and the **built-in Cron Scheduler** stay online 24/7 and automatically resume from encrypted `/app/data` after container restarts.

---

## Option 2: Google Cloud Run Scale-to-Zero (Fully Automated Self-Serve)

Best when automating provisioning via Stripe webhooks. Scales to zero when idle (~$1–$3/customer/mo).

### Quick Deploy a New Customer Instance

```bash
chmod +x deploy/gcp/cloudrun-deploy.sh

# Basic scale-to-zero deploy + automatic Cloud Scheduler cron job:
./deploy/gcp/cloudrun-deploy.sh acme alice@acme.com YOUR_GCP_PROJECT_ID us-central1

# Recommended: include a private GCS bucket for encrypted cold-start recovery of Telegram + Scheduled Tasks:
./deploy/gcp/cloudrun-deploy.sh acme alice@acme.com YOUR_GCP_PROJECT_ID us-central1 loom-state-acme
```

### How Scale-to-Zero Automation Works on Cloud Run
- **Telegram Webhooks**: Select **HTTPS Webhook** mode in *Connector Vault → Telegram Remote*.
  - Webhook secrets are deterministically derived from `TELEGRAM_WEBHOOK_SECRET` / `VAULT_ENCRYPTION_KEY`, so Telegram verification never breaks across cold starts.
  - On Cloud Run (`K_SERVICE` detected automatically), `/api/telegram/webhook/:bridgeId` awaits the agent's reply before returning `200 OK` so Cloud Run keeps CPU allocated until the response is delivered.
- **Google Cloud Scheduler**: `cloudrun-deploy.sh` configures a Cloud Scheduler job calling `POST /api/scheduler/tick` with `Authorization: Bearer <SCHEDULER_CRON_SECRET>` every 5 minutes. When a customer's scheduled task is due, Cloud Run wakes up, runs the task synchronously, notifies Telegram if enabled, and scales back down.
- **Authorized Domains**: Add each customer's Cloud Run hostname or custom domain to **Firebase Console → Authentication → Settings → Authorized domains** (custom wildcard subdomains under your own root domain only need to be added once if you map `*.yourdomain.com`).

---

## Environment Variables Reference

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `PORT` | Auto (`8080` on Cloud Run) | HTTP listen port (`3000` in local dev) |
| `ALLOWED_EMAIL` | Yes (per customer) | Customer email(s), comma-separated; use `*` only for open multi-user instances |
| `VAULT_ENCRYPTION_KEY` | Yes (production) | Unique 32+ char secret per customer for AES-256-GCM vault & runtime state encryption |
| `APP_URL` | Recommended | Public `https://` origin for OAuth & Telegram webhooks |
| `LOOM_DATA_DIR` | Recommended | Writable volume path (e.g. `/app/data`) for encrypted Telegram/Cron boot recovery |
| `SCHEDULER_CRON_SECRET` | For Cloud Scheduler | Shared bearer secret (`>= 16` chars) protecting `POST /api/scheduler/tick` |
| `TELEGRAM_WEBHOOK_SECRET` | Optional | Explicit HMAC secret for deterministic Telegram webhook tokens |
| `FIREBASE_PROJECT_ID` | Optional | Override `projectId` from `firebase-applet-config.json` |
| `FIREBASE_DATABASE_ID` | Optional | Override `firestoreDatabaseId` from `firebase-applet-config.json` |
