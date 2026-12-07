#!/usr/bin/env bash
# n8n 3.4.4 + Mailpit with plain `docker run` (same stack as docker-compose.yml, for machines without the compose plugin).
#   ./scripts/up.sh                                  # Claude replaced by the test writer in standins/
#   ANTHROPIC_ENV_FILE=~/keys/anthropic.env ./scripts/up.sh   # real Claude; the key goes straight into the container
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env.example; set +a
# Environment overrides for a second copy of the stack (CI uses STACK=brief-ci and other ports).
STACK="${STACK:-weekly-brief}"; N8N_PORT="${N8N_PORT_OVERRIDE:-$N8N_PORT}"; MAILPIT_PORT="${MAILPIT_PORT_OVERRIDE:-$MAILPIT_PORT}"; STANDINS_PORT="${STANDINS_PORT_OVERRIDE:-$STANDINS_PORT}"
S="http://host.docker.internal:${STANDINS_PORT}"
KEY_ARGS=()
if [ -n "${ANTHROPIC_ENV_FILE:-}" ]; then
  KEY_ARGS=(--env-file "$ANTHROPIC_ENV_FILE"); AI_BASE=https://api.anthropic.com
else
  AI_BASE="$S"
fi
docker network create "$STACK" >/dev/null 2>&1 || true
docker rm -f "$STACK-n8n" "$STACK-mailpit" >/dev/null 2>&1 || true
docker run -d --name "$STACK-mailpit" --network "$STACK" -p "${MAILPIT_PORT}:8025" axllent/mailpit:v1.27 >/dev/null
docker run -d --name "$STACK-n8n" --network "$STACK" -p "${N8N_PORT}:5678" \
  --add-host host.docker.internal:host-gateway \
  -v "$STACK-n8n-data:/home/node/.n8n" \
  ${KEY_ARGS[@]+"${KEY_ARGS[@]}"} \
  -e GENERIC_TIMEZONE=UTC -e TZ=UTC \
  -e N8N_BLOCK_ENV_ACCESS_IN_NODE=false -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_PERSONALIZATION_ENABLED=false \
  -e N8N_SECURE_COOKIE=false -e N8N_RUNNERS_TASK_TIMEOUT=120 \
  -e WEBHOOK_URL="http://localhost:${N8N_PORT}/" \
  -e BUSINESS_TZ=America/New_York -e SMTP_HOST="$STACK-mailpit" -e BRIEF_RUN_TOKEN="$BRIEF_RUN_TOKEN" \
  -e ANTHROPIC_BASE_URL="${ANTHROPIC_BASE_URL:-$AI_BASE}" -e ANTHROPIC_MODEL="${ANTHROPIC_MODEL}" \
  -e SHOPIFY_API_BASE="${SHOPIFY_API_BASE:-$S/shopify}" -e SHOPIFY_ADMIN_TOKEN="${SHOPIFY_ADMIN_TOKEN:-standin}" \
  -e STRIPE_API_BASE="${STRIPE_API_BASE:-$S/stripe}" -e STRIPE_SECRET_KEY="${STRIPE_SECRET_KEY:-standin}" \
  -e HUBSPOT_API_BASE="${HUBSPOT_API_BASE:-$S/hubspot}" -e HUBSPOT_TOKEN="${HUBSPOT_TOKEN:-standin}" \
  -e GA4_API_BASE="${GA4_API_BASE:-$S/ga4}" -e GA4_PROPERTY_ID="${GA4_PROPERTY_ID:-412093551}" -e GA4_ACCESS_TOKEN="${GA4_ACCESS_TOKEN:-standin}" \
  -e BANK_CSV_URL="${BANK_CSV_URL:-$S/bank/statement.csv}" \
  -e SLACK_WEBHOOK_URL="${SLACK_WEBHOOK_URL:-$S/slack/services/T000/B000/standin}" \
  n8nio/n8n:3.4.4 >/dev/null
printf 'n8n      http://localhost:%s\nMailpit  http://localhost:%s\n' "$N8N_PORT" "$MAILPIT_PORT"
printf 'Claude   %s\n' "${ANTHROPIC_BASE_URL:-$AI_BASE}"
