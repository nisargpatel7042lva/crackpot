#!/bin/bash
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
npx tsc --noEmit 2>&1 | head -40
echo "tsc exit: ${PIPESTATUS[0]}"
