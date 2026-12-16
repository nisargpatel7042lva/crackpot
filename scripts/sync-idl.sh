#!/bin/bash
# Copies the generated IDL + TS types into the web client. Run after every `anchor build`.
set -euo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
mkdir -p app/src/idl
cp target/idl/vault_heist.json app/src/idl/vault_heist.json
cp target/types/vault_heist.ts app/src/idl/vault_heist.ts
echo "synced: $(ls -1 app/src/idl | tr '\n' ' ')"
