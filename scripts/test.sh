#!/bin/bash
# MagicSVM integration tests (base + rollup + VRF + permissions in one process).
# Needs target/deploy/vault_heist.so and target/idl/vault_heist.json: run scripts/build.sh first.
# Extra args go to the test binary, e.g.  scripts/test.sh cracking
set -uo pipefail
. "$(dirname "$0")/env.sh"
cd "$VH_ROOT"
cargo +stable test --manifest-path tests-magicsvm/Cargo.toml -- --test-threads=4 "$@" 2>&1 | tee "$HOME/vh-test.log" | tail -80
