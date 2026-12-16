#!/bin/bash
# Starts the client dev server on 127.0.0.1:5190.
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT/app"
exec npx vite --host 127.0.0.1 --port 5190
