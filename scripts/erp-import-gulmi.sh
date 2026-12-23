#!/usr/bin/env bash
# Load the Gulmi purchase of 2026-06-11 (31 parchment lots) into the ERP and put it in the store.
# Run on VM 200 after the round-56 update:  bash /tmp/erp-import-gulmi.sh
set -eu
C=$(docker ps --format '{{.Names}}' | grep -iE 'api' | grep -viE 'web|worker' | head -1)
[ -n "$C" ] || { echo "!! API container not found (docker ps)"; exit 1; }
echo "== API container: $C"
# the script copied next to this file wins over the one built into the image
S=/tmp/import_gulmi_20260611.py
if [ -f "$S" ]; then
  run() { docker exec -i -w /workspace -e PYTHONPATH=/workspace "$@" "$C" python - < "$S"; }
else
  run() { docker exec -w /workspace -e PYTHONPATH=/workspace "$@" "$C" python scripts/import_gulmi_20260611.py; }
fi
echo "== 1. Check (nothing written)"
run -e DRY_RUN=1
echo "== 2. Import"
run
