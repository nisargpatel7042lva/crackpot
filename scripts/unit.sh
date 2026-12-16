#!/bin/bash
# Native unit tests (scoring + payout maths). No SBF toolchain needed.
set -uo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
cargo test -p vault_heist --lib 2>&1 | tee "$HOME/vh-unit.log" | tail -60
