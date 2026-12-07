#!/usr/bin/env bash
# The workflow end to end inside a real n8n 3.4.4 (Docker): import, two Mondays with three readers each, the test
# writer in place of Claude (its first draft in a flagged week types a number, so the retry loop runs), then the
# same hours again to show the delivery log stops repeats.
# Uses its own stack name and ports, so it can run next to a working copy.  bash test/n8n.e2e.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export STACK=brief-ci N8N_PORT_OVERRIDE="${N8N_PORT_OVERRIDE:-45679}" MAILPIT_PORT_OVERRIDE="${MAILPIT_PORT_OVERRIDE:-45726}" STANDINS_PORT_OVERRIDE="${STANDINS_PORT_OVERRIDE:-45711}"
export RUN_LOG="${RUNNER_TEMP:-/tmp}/brief-ci-run.json"
node standins/server.mjs --port "$STANDINS_PORT_OVERRIDE" & SPID=$!
cleanup() { kill "$SPID" 2>/dev/null || true; ./scripts/down.sh --purge >/dev/null; }
trap cleanup EXIT
./scripts/up.sh
node scripts/provision.mjs --reset > /dev/null
node scripts/run-weeks.mjs 2026-10-12 2026-11-02
node scripts/run-weeks.mjs 2026-11-02        # the same hours again: the delivery log means nobody is due
node test/n8n-e2e-check.mjs
