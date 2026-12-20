#!/bin/bash
# Installs the web client's dependencies and type-checks it. Output goes to ~/vh-app.log. Exit code is
# non-zero if the install or the type-check fails.
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
npm install --no-audit --no-fund 2>&1 | tail -15 | tee ~/vh-app.log
if [ "${PIPESTATUS[0]}" -ne 0 ]; then echo "npm install FAILED"; exit 1; fi
echo "=== typecheck ===" | tee -a ~/vh-app.log
npx tsc --noEmit 2>&1 | head -60 | tee -a ~/vh-app.log
status=${PIPESTATUS[0]}
echo "=== tsc exit: $status ===" | tee -a ~/vh-app.log
exit "$status"
