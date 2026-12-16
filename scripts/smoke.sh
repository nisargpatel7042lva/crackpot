#!/bin/bash
# Devnet end-to-end smoke test. Log: ~/vh-smoke.log
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
npx --yes tsx scripts/smoke.ts 2>&1 | tee ~/vh-smoke.log
