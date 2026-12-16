# Vault Heist - shared shell prelude. Source it from every script:
#   . "$(dirname "$0")/env.sh"
#
# WSL non-interactive shells do not pick up cargo/solana/avm from the profile, and `node` on PATH
# can be the apt build. Anchor shells out to npm, so nvm must be active when it exists.

export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
nvm use 22.16.0 >/dev/null 2>&1 || true

export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"

export VH_ROOT="$HOME/dev/vault_heist"
