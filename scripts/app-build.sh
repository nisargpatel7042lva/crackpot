#!/bin/bash
# Type-checks and builds the web client. Runs `npm run build` (tsc --noEmit && vite build), so a type error
# stops it before vite runs and the exit code is non-zero.
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
npm run build 2>&1 | tail -25 | tee ~/vh-appbuild.log
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ]; then
  echo "APP BUILD FAILED (exit $status)"
  exit "$status"
fi
echo "APP BUILD OK"
