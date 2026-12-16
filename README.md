# Vault Heist

A Mastermind vault with real money in it, built for MagicBlock Solana Blitz v11 ("Play the Market").

A creator locks a seed into a vault. A VRF picks a secret code **inside a Private Ephemeral Rollup (TEE)**. The secret lives in an account whose permission has **no members**, so nobody can read it, the creator included. Players buy guesses; each guess returns black/white feedback that only that player can see. First exact match takes the pot. If the clock runs out, the closest guesser gets a consolation share.

## Layout

| Path | What |
| --- | --- |
| `programs/vault_heist` | Anchor program (`lib.rs`), pure `scoring.rs` and `payout.rs` |
| `tests-magicsvm` | 16 in-process base + ER integration tests (MagicSVM 0.3.0) |
| `app` | Vite + React + TypeScript client (`chain.ts` is the whole chain layer) |
| `scripts` | WSL helpers: `unit.sh`, `build.sh`, `test.sh`, `sync-idl.sh`, `app-check.sh`, `app-build.sh` |

Program ID (localnet and devnet): `CHsJB2rZ9jg6cRxvgNusj4oRJVW2FDNJtEjfmDEf6i8`. The keypair lives in `target/deploy/` and is git-ignored.

## Accounts

- `Vault` (public): pot, clock, guess count, best black count and who holds it, roster.
- `Secret` (private, no members): the code. Only the program can read it.
- `Seat` (private to the player's session key): their guess history and feedback.

Lamports stay in seat accounts. Guess fees are virtual counters (`Seat.spent`, `Vault.fees`) until `settle_vault` sweeps them on base, so no lamport-diff commits are needed.

## Flow

1. `create_vault` + `delegate_vault` (base, one wallet approval).
2. `init_vault_permission`, `init_secret_permission` (rollup). `request_secret` refuses to run until the secret is locked.
3. VRF callback writes the code, vault goes Active.
4. `join_vault` + `delegate_seat` (base), then `init_seat_permission` + `register_seat` (rollup). Max 8 seats.
5. `submit_guess`: pay the fee (`guess_fee + fee_step * guesses_made`), 36-slot cooldown.
6. Cracked, expired (`expire_vault`, signer-less), or aborted. `end_vault` commits and undelegates, `settle_vault` pays out on base.

Payouts: cracked = cracker gets seed + fees minus the creator's cut of fees. Expired = closest guesser gets `consolation_bps` of fees, creator gets the rest including the seed. Aborted = seed back to creator.

## Build and test (WSL)

```bash
scripts/unit.sh    # native unit tests (scoring, payouts)
scripts/build.sh   # anchor build --ignore-keys  (standard SBF build)
scripts/test.sh    # MagicSVM integration tests
scripts/sync-idl.sh && scripts/app-check.sh   # copy IDL, install, typecheck the client
```

Status: 17 unit tests and 16 MagicSVM tests pass. The client type-checks and bundles. **Deployed on devnet** (SBPF v3, 359,216 bytes) and verified end to end with `scripts/smoke.sh`: create, VRF opens the vault in about 1 s, join, private guesses, secret and seat unreadable to the session key and to a stranger respectively, expire, `end_vault`, `settle_vault`. Not yet exercised on devnet: a cracked vault (needs the secret, which nobody can read), the crank, and the browser UI with a real Phantom wallet.

Redeploy or upgrade with `scripts/deploy-devnet.sh` (`check` prints balance and program state only).

## Run the client

```bash
cd app && npm run dev          # http://127.0.0.1:5190, devnet by default
```

`?net=local` targets a local stack. `?dev=1` shows a throwaway "Dev wallet" (fund it from the CLI wallet on devnet).

## Devnet deploy notes

- Devnet (Agave 4.5.0) rejects SBPF v0 to v2. Build v3: `cargo build-sbf --tools-version v1.54 --arch v3`, and deploy with an Agave 4.5.0 CLI.
- `ephemeral-rollups-sdk` must stay on 0.18.x (0.20 only works on devnet-us and its `#[vrf]` does not compile).
- devnet-tee runs validator 2.0.5. The crank (`schedule_expiry`) may need a running hydra-cranker, so the client calls `expire_vault` itself when time is up. Treat the crank as a bonus.
- The rollup clock runs about 2.5 s behind device clocks; the client syncs it.

## Known limits

- **TEE trust.** "Nobody can read the code" holds only as far as you trust the TEE validator and its attestation.
- **Bots.** Mastermind is solvable by a program in a handful of guesses. Difficulty (`symbols ^ code_len`, minimum 1000) and `fee_step` are the tuning knobs: a rising fee makes brute force cost real money.
- **8 seats** per vault, bounded by the settle transaction size.
- Session keys sit in browser `localStorage`. Losing one loses that seat's private history (the funds are still refunded on settle).
