#!/bin/bash
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
npx vite build 2>&1 | tail -15 | tee ~/vh-appbuild.log
