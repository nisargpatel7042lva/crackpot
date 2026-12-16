#!/bin/bash
# Builds the program (.so + IDL) for MagicSVM tests and the web client.
#   anchor build --ignore-keys: `anchor keys sync` would rewrite declare_id! with a local keypair.
set -uo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
anchor build --ignore-keys 2>&1 | tee "$HOME/vh-build.log" | tail -60
echo "== artifacts =="
ls -la target/deploy/*.so target/idl/*.json target/types/*.ts 2>&1
