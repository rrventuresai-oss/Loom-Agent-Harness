#!/usr/bin/env bash
set -euo pipefail

# Provision an isolated single-tenant Loom Agent Harness instance on Google Cloud Run.
# Usage:
#   ./deploy/gcp/cloudrun-deploy.sh <customer-slug> <customer-email> <gcp-project-id> [region] [gcs-bucket-for-state]
#
# Example:
#   ./deploy/gcp/cloudrun-deploy.sh acme alice@acme.com my-gcp-project us-central1

CUSTOMER_SLUG="${1:?Usage: $0 <customer-slug> <customer-email> <gcp-project-id> [region] [gcs-bucket]}"
CUSTOMER_EMAIL="${2:?Customer email is required}"
GCP_PROJECT="${3:?GCP project ID is required}"
REGION="${4:-us-central1}"
STATE_BUCKET="${5:-}"

SERVICE_NAME="loom-${CUSTOMER_SLUG}"
VAULT_KEY="$(openssl rand -hex 32)"
CRON_SECRET="$(openssl rand -hex 32)"
TG_SECRET="$(openssl rand -hex 24)"

echo "==> Deploying isolated Loom instance '${SERVICE_NAME}' for ${CUSTOMER_EMAIL} in ${GCP_PROJECT} (${REGION})..."

DEPLOY_ARGS=(
  run deploy "${SERVICE_NAME}"
  --project="${GCP_PROJECT}"
  --region="${REGION}"
  --source=.
  --allow-unauthenticated
  --port=8080
  --memory=512Mi
  --cpu=1
  --min-instances=0
  --max-instances=3
  --timeout=120
  --set-env-vars="NODE_ENV=production,ALLOWED_EMAIL=${CUSTOMER_EMAIL},VAULT_ENCRYPTION_KEY=${VAULT_KEY},SCHEDULER_CRON_SECRET=${CRON_SECRET},TELEGRAM_WEBHOOK_SECRET=${TG_SECRET},LOOM_DATA_DIR=/app/data"
)

if [[ -n "${STATE_BUCKET}" ]]; then
  echo "==> Mounting Cloud Storage FUSE bucket '${STATE_BUCKET}' at /app/data for cold-start recovery..."
  DEPLOY_ARGS+=(
    --add-volume="name=loom-data,type=cloud-storage,bucket=${STATE_BUCKET}"
    --add-volume-mount="volume=loom-data,mount-path=/app/data"
  )
fi

gcloud "${DEPLOY_ARGS[@]}"

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" \
  --project="${GCP_PROJECT}" \
  --region="${REGION}" \
  --format='value(status.url)')"

echo "==> Updating APP_URL to ${SERVICE_URL}..."
gcloud run services update "${SERVICE_NAME}" \
  --project="${GCP_PROJECT}" \
  --region="${REGION}" \
  --update-env-vars="APP_URL=${SERVICE_URL}"

SCHEDULER_JOB="${SERVICE_NAME}-cron-tick"
echo "==> Creating/updating Google Cloud Scheduler job '${SCHEDULER_JOB}' (every 5 minutes)..."
if gcloud scheduler jobs describe "${SCHEDULER_JOB}" --project="${GCP_PROJECT}" --location="${REGION}" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "${SCHEDULER_JOB}" \
    --project="${GCP_PROJECT}" \
    --location="${REGION}" \
    --schedule="*/5 * * * *" \
    --uri="${SERVICE_URL}/api/scheduler/tick" \
    --http-method=POST \
    --update-headers="Authorization=Bearer ${CRON_SECRET},Content-Type=application/json" \
    --message-body="{}"
else
  gcloud scheduler jobs create http "${SCHEDULER_JOB}" \
    --project="${GCP_PROJECT}" \
    --location="${REGION}" \
    --schedule="*/5 * * * *" \
    --uri="${SERVICE_URL}/api/scheduler/tick" \
    --http-method=POST \
    --headers="Authorization=Bearer ${CRON_SECRET},Content-Type=application/json" \
    --message-body="{}"
fi

echo ""
echo "=================================================================="
echo "Hosted Loom Instance Ready!"
echo "  Customer Email : ${CUSTOMER_EMAIL}"
echo "  Instance URL   : ${SERVICE_URL}"
echo "  Cloud Scheduler: ${SCHEDULER_JOB} -> POST ${SERVICE_URL}/api/scheduler/tick"
echo "  Reminder       : Add ${SERVICE_URL#https://} to Firebase Auth > Authorized domains."
echo "=================================================================="
