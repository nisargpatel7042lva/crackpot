#!/bin/bash
# Deploys or upgrades Vault Heist on devnet. Extends the program-data account first when the new
# binary is bigger than what's allocated. The IDL is bundled in the client, not stored on chain.
# Uses MagicBlock's devnet RPC: the public api.devnet.solana.com rate-limits (429).
# Devnet (Agave 4.5) only accepts SBPF v3 programs, and the Solana 3.x CLI can't read v3 files:
# build v3 with platform-tools v1.54 and deploy with the Agave 4.5.0 CLI (or set SOLANA_BIN).
# Pass `check` to only print the balance and program state.
set -uo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
SOLANA_BIN="${SOLANA_BIN:-$HOME/tools/agave-4.5.0/solana-release/bin/solana}"
[ -x "$SOLANA_BIN" ] || SOLANA_BIN="$(command -v solana)"
solana() { "$SOLANA_BIN" "$@"; }
URL="${DEVNET_RPC:-https://rpc.magicblock.app/devnet}"
KP=target/deploy/vault_heist-keypair.json
SO=target/deploy/vault_heist.so
PID="$(solana-keygen pubkey "$KP")"
echo "cli: $("$SOLANA_BIN" --version)"
echo "program id: $PID"
echo "payer: $(solana address)"
echo "balance: $(solana balance --url "$URL")"
solana program show "$PID" --url "$URL" 2>&1 | grep -E "Last Deployed|Data Length|Balance|Authority|Error" || echo "not deployed yet"
[ "${1:-}" = "check" ] && exit 0

if ! readelf -h "$SO" 2>/dev/null | grep -q "Flags: *0x3"; then
  echo "building SBPF v3"
  cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/vault_heist/Cargo.toml 2>&1 | tail -3
fi
readelf -h "$SO" | grep Flags
echo "size: $(stat -c %s "$SO")"

if solana program show "$PID" --url "$URL" >/dev/null 2>&1; then
  HAVE=$(solana program show "$PID" --url "$URL" | awk '/Data Length/ {print $3}')
  NEED=$(stat -c %s "$SO")
  if [ "$NEED" -gt "$HAVE" ]; then
    EXTRA=$(( NEED - HAVE + 20000 ))
    echo "extending program data by $EXTRA bytes"
    solana program extend "$PID" "$EXTRA" --url "$URL" 2>&1 | tail -2
  fi
fi
solana program deploy "$SO" --program-id "$KP" --url "$URL" \
  --with-compute-unit-price 10000 --max-sign-attempts 30 2>&1 | tail -5
echo "after: $(solana balance --url "$URL")"
solana program show "$PID" --url "$URL" 2>&1 | grep -E "Last Deployed|Data Length|Balance|Authority"
