#!/bin/bash
# Type-checks the web client. Exit code is tsc's; prints TSC_OK when clean.
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
npx tsc --noEmit 2>&1 | head -40
status=${PIPESTATUS[0]}
echo "tsc exit: $status"
[ "$status" -eq 0 ] && echo TSC_OK
exit "$status"
