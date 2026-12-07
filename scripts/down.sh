#!/usr/bin/env bash
# Stops the stack. --purge also removes the n8n volume (workflows, data tables, executions).
set -euo pipefail
docker rm -f weekly-brief-n8n weekly-brief-mailpit >/dev/null 2>&1 || true
if [ "${1:-}" = "--purge" ]; then docker volume rm weekly-brief-n8n-data >/dev/null 2>&1 || true; docker network rm weekly-brief >/dev/null 2>&1 || true; fi
echo stopped
