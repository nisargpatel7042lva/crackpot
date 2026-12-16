#!/bin/bash
# Sends devnet SOL from the CLI wallet to an address: fund.sh <address> <sol>
. "$(dirname "$0")/env.sh"
SOLANA_BIN="${SOLANA_BIN:-$HOME/tools/agave-4.5.0/solana-release/bin/solana}"
URL="${DEVNET_RPC:-https://rpc.magicblock.app/devnet}"
"$SOLANA_BIN" transfer "$1" "$2" --url "$URL" --allow-unfunded-recipient 2>&1 | tail -3
echo "recipient balance: $("$SOLANA_BIN" balance "$1" --url "$URL")"
