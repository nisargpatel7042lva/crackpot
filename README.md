# Crackpot

**Crack the shelf. Take the pot.**

Play it: **https://playcrackpot.vercel.app** (free practice board, no wallet needed; real games run on Solana devnet with test coins).

A Mastermind-style game with real money in it, built for MagicBlock Solana Blitz v11 ("Play the Market").

A host locks a seed into a pot. A VRF picks a secret row of 4 different drinks **inside a Private Ephemeral Rollup (TEE)**. The secret lives in an account whose permission has **no members**, so nobody can read it, the host included. Players buy guesses; each guess returns black/white clues that only that player can see. Every guess grows the pot. First exact match takes the whole pot. If the clock runs out, the closest guesser gets a consolation share.

## MagicBlock features used

| Feature | Where |
| --- | --- |
| Ephemeral Rollup | Vault and seats are delegated; guesses run gasless on the rollup |
| Private ER (TEE) | Secret and each player's clues are private accounts with ER-local permissions |
| VRF | Picks the secret code (a no-repeat shuffle) inside the rollup |
| Session keys | One wallet approval to join, then guesses are signed silently |
| Crank | Schedules expiry so a game ends with nobody online |
| Commit and undelegate | `end_vault` brings the result back to Solana, `settle_vault` pays out on base |

Program ID (localnet and devnet): `CHsJB2rZ9jg6cRxvgNusj4oRJVW2FDNJtEjfmDEf6i8`. The keypair lives in `target/deploy/` and is git-ignored.

## Layout

| Path | What |
| --- | --- |
| `programs/vault_heist` | Anchor program (`lib.rs`), pure `scoring.rs` and `payout.rs` |
| `tests-magicsvm` | 20 in-process base + ER integration tests (MagicSVM 0.3.0) |
| `app` | Vite + React + TypeScript client (`chain.ts` is the whole chain layer) |
| `scripts` | WSL helpers: `unit.sh`, `build.sh`, `test.sh`, `sync-idl.sh`, `deploy-devnet.sh`, `smoke.sh` |

(The code keeps its working name `vault_heist`; the game is called Crackpot.)

## Accounts

- `Vault` (public): pot, clock, guess count, best black count and who holds it, roster.
- `Secret` (private, no members): the code. Only the program can read it.
- `Seat` (private to the player's session key): their guess history and clues.

Lamports stay in seat accounts. Guess fees are virtual counters (`Seat.spent`, `Vault.fees`) until `settle_vault` sweeps them on base, so no lamport-diff commits are needed.

## Flow

1. `create_vault` + `delegate_vault` (base, one wallet approval).
2. `init_vault_permission`, `init_secret_permission` (rollup). `request_secret` refuses to run until the secret is locked.
3. VRF callback writes the code and the vault opens in the **Lobby**. The secret exists but the clock does not run.
4. `join_vault` + `delegate_seat` (base), then `init_seat_permission` + `register_seat` (rollup). Max 8 seats. Friends can join as long as the lobby is open, and nobody is charged for waiting.
5. The host calls `start_game` (their wallet signs): the vault goes Active and the clock runs for `duration_secs` from that moment.
6. `submit_guess`: pay the fee (`guess_fee + fee_step * guesses_made`), 36-slot cooldown.
7. Cracked, expired (`expire_vault`, signer-less), or aborted. `end_vault` commits and undelegates, `settle_vault` pays out on base.

Fallbacks, so a game can never trap anyone's money:

- The host can call the game off any time before it starts (`abort_vault`, host only).
- A lobby the host never starts times out after 1 hour (`LOBBY_TIMEOUT_SECS`): `expire_vault`, which needs no signer, calls it off. A late `start_game` is refused (`LobbyOver`).
- A vault whose VRF never answers is aborted the same way after 3 minutes.
- Once a game is Active it cannot be cancelled, because players have paid in.
- A called-off game ends like any other: `settle_vault` returns the seed to the host and every seat's full credit to its wallet.

Payouts: cracked = cracker gets seed + fees minus the host's cut of fees. Expired = closest guesser gets `consolation_bps` of fees, host gets the rest including the seed. Aborted = seed back to the host, every player's credit back to them.

## Secret codes never repeat a drink

`code_from_randomness` deals the code from a shuffled pool, so every drink in the secret is different and the player picker can lock a drink once it is on the shelf. With 6 drinks in 4 slots there are 360 possible codes. The program refuses games with fewer than 300 possible codes (`TooEasy`) or fewer kinds than slots (`BadParams`).

## Build and test (WSL)

```bash
scripts/unit.sh    # native unit tests (scoring, payouts)
scripts/build.sh   # anchor build --ignore-keys  (standard SBF build)
scripts/test.sh    # MagicSVM integration tests
scripts/sync-idl.sh && scripts/app-check.sh   # copy IDL, install, typecheck the client
```

Status: 18 unit tests and 20 MagicSVM tests pass. **Deployed on devnet** (SBPF v3) and verified end to end with `scripts/smoke.sh`: create, VRF opens the lobby in about 1 s, join, guesses refused until the host starts, `start_game`, private guesses, secret and seat unreadable to a stranger, expire, `end_vault`, `settle_vault`. `SMOKE_CANCEL=1 scripts/smoke.sh` checks the call-off path. After an upgrade the TEE rollup can take a couple of minutes to load the new binary. A cracked, paid-out game is visible on the live site; each payout links to its Solana Explorer transaction.

Redeploy or upgrade with `scripts/deploy-devnet.sh` (`check` prints balance and program state only).

## Run the client

```bash
cd app && npm run dev          # http://127.0.0.1:5190, devnet by default
```

`?net=local` targets a local stack. `?dev=1` shows a throwaway "Dev wallet" (fund it from the CLI wallet on devnet).

The site uses Vercel Web Analytics (anonymous page views, no cookies, no wallet or game data).

## Devnet deploy notes

- Devnet (Agave 4.5.0) rejects SBPF v0 to v2. Build v3: `cargo build-sbf --tools-version v1.54 --arch v3`, and deploy with an Agave 4.5.0 CLI.
- `ephemeral-rollups-sdk` must stay on 0.18.x (0.20 only works on devnet-us and its `#[vrf]` does not compile).
- The crank (`schedule_expiry`) may need a running cranker, so the client calls `expire_vault` itself when time is up. Treat the crank as a bonus.
- The rollup clock runs about 2.5 s behind device clocks; the client syncs it.

## Known limits

- **TEE trust.** "Nobody can read the code" holds only as far as you trust the TEE validator and its attestation. The in-app badge verifies a fresh Intel TDX quote for the rollup; it proves genuine secure hardware, not which code is running.
- **Bots.** Mastermind is solvable by a program in a handful of guesses. A rising fee (`fee_step`) makes brute force cost real money, and more drink kinds make the space bigger.
- **8 seats** per game, bounded by the settle transaction size.
- Session keys sit in browser `localStorage`. Losing one loses that seat's private history (the funds are still refunded on settle).
- Devnet only: test coins, no real money. Not audited.
