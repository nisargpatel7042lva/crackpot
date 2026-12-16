#!/bin/bash
# Installs the web client's dependencies and type-checks it. Output goes to ~/vh-app.log.
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
{
  npm install --no-audit --no-fund 2>&1 | tail -15
  echo "=== typecheck ==="
  npx tsc --noEmit 2>&1 | head -60
  echo "=== tsc exit: ${PIPESTATUS[0]} ==="
} 2>&1 | tee ~/vh-app.log
