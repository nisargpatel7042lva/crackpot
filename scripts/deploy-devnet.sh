#!/bin/bash
# Deploys or upgrades Vault Heist on devnet. Extends the program-data account first when the new
# binary is bigger than what's allocated. The IDL is bundled in the client, not stored on chain.
# Uses MagicBlock's devnet RPC: the public api.devnet.solana.com rate-limits (429).
# Devnet (Agave 4.5) only accepts SBPF v3 programs, and the Solana 3.x CLI can't read v3 files:
# build v3 with platform-tools v1.54 and deploy with the Agave 4.5.0 CLI (or set SOLANA_BIN).
# Pass `check` to only print the balance and program state.
#
# Every step is checked: a failed build, extend or deploy stops the script with a non-zero exit instead of
# carrying on. After an upgrade the rollup keeps running the OLD binary for about two minutes, so the script
# then waits (at least ROLLUP_MIN_WAIT seconds, default 150, then until the rollup reports the new binary)
# before it returns. Set SKIP_ROLLUP_WAIT=1 to skip that wait.
set -uo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
SOLANA_BIN="${SOLANA_BIN:-$HOME/tools/agave-4.5.0/solana-release/bin/solana}"
[ -x "$SOLANA_BIN" ] || SOLANA_BIN="$(command -v solana)"
solana() { "$SOLANA_BIN" "$@"; }
die() { echo "DEPLOY FAILED: $*"; exit 1; }
URL="${DEVNET_RPC:-https://rpc.magicblock.app/devnet}"
KP=target/deploy/vault_heist-keypair.json
SO=target/deploy/vault_heist.so
PID="$(solana-keygen pubkey "$KP")"
deployed_slot() { solana program show "$PID" --url "$URL" 2>/dev/null | awk '/Last Deployed In Slot/ {print $NF}'; }
echo "cli: $("$SOLANA_BIN" --version)"
echo "program id: $PID"
echo "payer: $(solana address)"
echo "balance: $(solana balance --url "$URL")"
solana program show "$PID" --url "$URL" 2>&1 | grep -E "Last Deployed|Data Length|Balance|Authority|Error" || echo "not deployed yet"
[ "${1:-}" = "check" ] && exit 0

[ -f "$SO" ] || die "$SO does not exist: run scripts/build.sh first"
if ! readelf -h "$SO" 2>/dev/null | grep -q "Flags: *0x3"; then
  echo "building SBPF v3"
  cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/vault_heist/Cargo.toml 2>&1 | tail -3
  [ "${PIPESTATUS[0]}" -eq 0 ] || die "cargo build-sbf failed"
  readelf -h "$SO" 2>/dev/null | grep -q "Flags: *0x3" || die "the binary is still not SBPF v3 after building"
fi
readelf -h "$SO" | grep Flags
echo "size: $(stat -c %s "$SO")"

BEFORE_SLOT="$(deployed_slot)"
if solana program show "$PID" --url "$URL" >/dev/null 2>&1; then
  HAVE=$(solana program show "$PID" --url "$URL" | awk '/Data Length/ {print $3}')
  NEED=$(stat -c %s "$SO")
  if [ "$NEED" -gt "$HAVE" ]; then
    EXTRA=$(( NEED - HAVE + 20000 ))
    echo "extending program data by $EXTRA bytes"
    solana program extend "$PID" "$EXTRA" --url "$URL" 2>&1 | tail -2
    [ "${PIPESTATUS[0]}" -eq 0 ] || die "solana program extend failed"
  fi
fi
solana program deploy "$SO" --program-id "$KP" --url "$URL" \
  --with-compute-unit-price 10000 --max-sign-attempts 30 2>&1 | tail -5
[ "${PIPESTATUS[0]}" -eq 0 ] || die "solana program deploy failed (nothing was upgraded, or it stopped half-way: run 'deploy-devnet.sh check')"
echo "after: $(solana balance --url "$URL")"
solana program show "$PID" --url "$URL" 2>&1 | grep -E "Last Deployed|Data Length|Balance|Authority"
AFTER_SLOT="$(deployed_slot)"
[ -n "$AFTER_SLOT" ] || die "cannot read the program's deployed slot after deploying"

if [ "$BEFORE_SLOT" = "$AFTER_SLOT" ]; then
  echo "binary unchanged on devnet (slot $AFTER_SLOT): no rollup wait needed"
  exit 0
fi
if [ "${SKIP_ROLLUP_WAIT:-0}" = "1" ]; then
  echo "WARNING: upgraded, and SKIP_ROLLUP_WAIT=1: the rollup may run the old binary for ~2 minutes"
  exit 0
fi
MIN="${ROLLUP_MIN_WAIT:-150}"
echo "upgraded (slot $BEFORE_SLOT -> $AFTER_SLOT). The rollup needs about two minutes to load it: waiting at least ${MIN}s"
for ((s = MIN; s > 0; s -= 30)); do echo "  ${s}s left"; sleep $(( s < 30 ? s : 30 )); done
(cd "$VH_ROOT/app" && npx --yes tsx scripts/rollup-ready.ts 240) || die "the rollup did not report the new binary in time: do not smoke test yet"
echo "DEPLOY OK: devnet and the rollup both run the new binary"
