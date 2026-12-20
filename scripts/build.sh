#!/bin/bash
# Builds the program (.so + IDL) for MagicSVM tests and the web client.
#   anchor build --ignore-keys: `anchor keys sync` would rewrite declare_id! with a local keypair.
# Exits non-zero if the compile fails OR if the binary on disk is older than the source (a failed build
# leaves the previous artifacts behind, and `ls` of them used to make the script look successful).
set -uo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
anchor build --ignore-keys 2>&1 | tee "$HOME/vh-build.log" | tail -60
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ]; then
  echo "BUILD FAILED: anchor exited $status (full log: ~/vh-build.log)"
  exit "$status"
fi
echo "== artifacts =="
ls -la target/deploy/*.so target/idl/*.json target/types/*.ts 2>&1 || { echo "BUILD FAILED: artifacts missing"; exit 1; }
stale=$(find programs -type f \( -name '*.rs' -o -name 'Cargo.toml' \) -newer target/deploy/vault_heist.so | head -1)
if [ -n "$stale" ]; then
  echo "BUILD FAILED: $stale is newer than target/deploy/vault_heist.so, so the binary is stale"
  exit 1
fi
echo "BUILD OK"
