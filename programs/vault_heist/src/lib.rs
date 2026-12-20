//! Vault Heist: a vault locked behind a code nobody can read, cracked by paying per guess.
//!
//! Accounts (all PDAs of this program):
//!   Vault   public   pot, clock, guess count, closest score. Delegated to the TEE rollup.
//!   Secret  PRIVATE  the code. Written by the VRF callback inside the TEE, with a permission that
//!                    has NO members, so no wallet, no session key and not even the vault's creator
//!                    can ever read it. Only this program, running in the TEE, does.
//!   Seat    PRIVATE  one per wallet: prepaid guess credit plus the black/white feedback for that
//!                    wallet's own guesses, readable only by its session key.
//!
//! Lifecycle:
//!   base:  create_vault -> delegate_vault (vault + secret)
//!   ER:    init_vault_permission, init_secret_permission, request_secret  ->  VRF callback
//!          (status Setup -> Lobby: the code exists, the clock does NOT run)
//!   base:  join_vault + delegate_seat (any time, from any wallet, up to MAX_SEATS)
//!   ER:    init_seat_permission, register_seat; friends gather in the lobby
//!   ER:    start_game (host) -> Active, the clock starts; or abort_vault (host, any time before)
//!          / expire_vault (anyone, after LOBBY_TIMEOUT_SECS) -> Aborted, everyone refunded
//!   ER:    submit_guess (gasless, ~10ms) until the code is matched (Cracked), the clock runs out
//!          (Expired; `expire_vault` or the crank from `schedule_expiry`)
//!   ER:    end_vault -> commit + undelegate vault, secret and every registered seat
//!   base:  settle_vault -> pays the cracker / creator / closest player and refunds unspent credit
//!
//! Money: guess fees never move on the rollup. `Seat.spent` and `Vault.fees` are counters; the
//! lamports stay in the seat accounts until `settle_vault` sweeps them on the base layer.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{self, transfer, Transfer};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::CreateEphemeralPermissionCpi,
        structs::{EphemeralMembersArgs, EphemeralPermission, Member, AUTHORITY_FLAG, PERMISSION_SEED, TX_LOGS_FLAG},
    },
    anchor::{commit, delegate, ephemeral, vrf, vrf_callback},
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    cpi::DelegateConfig,
    ephem::MagicIntentBundleBuilder,
    vrf::{
        consts::{program_identity_pubkey, scoped_vrf_identity_const},
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
};

pub mod payout;
pub mod scoring;
pub mod state;

use state::*;

declare_id!("CHsJB2rZ9jg6cRxvgNusj4oRJVW2FDNJtEjfmDEf6i8");

pub const VAULT_SEED: &[u8] = b"vault";
pub const SECRET_SEED: &[u8] = b"secret";
pub const SEAT_SEED: &[u8] = b"seat";

/// Codes with fewer possibilities than this are rejected: a bot would crack them for free.
pub const MIN_CODE_SPACE: u64 = 300;
/// The ER's default VRF queue (the one to use when the request itself runs inside the rollup).
const DEFAULT_EPHEMERAL_QUEUE: Pubkey = pubkey!("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
const VRF_CALLBACK_IDENTITY: Pubkey = Pubkey::new_from_array(scoped_vrf_identity_const(&crate::ID).0);
/// How often the rollup scheduler calls `expire_vault`.
pub const EXPIRY_CRANK_MILLIS: i64 = 1_000;

fn permission_rent(members: usize) -> u64 {
    ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(members) as u32)
}

/// Everything a creator chooses. The secret itself is not a parameter: the VRF picks it.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct VaultParams {
    pub code_len: u8,
    pub symbols: u8,
    pub seed_lamports: u64,
    pub guess_fee: u64,
    pub fee_step: u64,
    pub creator_bps: u16,
    pub consolation_bps: u16,
    pub duration_secs: u32,
}

#[ephemeral]
#[program]
pub mod vault_heist {
    use super::*;

    // ---------------------------------------------------------------- base layer

    /// Base. Stakes the seed into a new vault and creates its (empty) secret. Both accounts are
    /// pre-funded with the rent of the ER-local permission each will get after delegation.
    pub fn create_vault(ctx: Context<CreateVault>, vault_id: u64, p: VaultParams) -> Result<()> {
        require!((MIN_CODE..=MAX_CODE as u8).contains(&p.code_len), HeistError::BadParams);
        require!((MIN_SYMBOLS..=MAX_SYMBOLS).contains(&p.symbols), HeistError::BadParams);
        require!(p.seed_lamports > 0 && p.guess_fee > 0, HeistError::BadParams);
        require!(p.creator_bps <= MAX_CREATOR_BPS && p.consolation_bps <= MAX_CONSOLATION_BPS, HeistError::BadParams);
        require!((MIN_DURATION_SECS..=MAX_DURATION_SECS).contains(&p.duration_secs), HeistError::BadParams);
        // Every code uses each drink at most once, so there must be at least as many drinks as places.
        require!(p.symbols >= p.code_len, HeistError::BadParams);
        require!(scoring::code_space(p.symbols, p.code_len) >= MIN_CODE_SPACE, HeistError::TooEasy);

        let sys = ctx.accounts.system_program.key();
        let from = ctx.accounts.authority.to_account_info();
        transfer(
            CpiContext::new(sys, Transfer { from: from.clone(), to: ctx.accounts.vault.to_account_info() }),
            p.seed_lamports.checked_add(permission_rent(0)).ok_or(HeistError::Overflow)?,
        )?;
        transfer(
            CpiContext::new(sys, Transfer { from, to: ctx.accounts.secret.to_account_info() }),
            permission_rent(0),
        )?;

        let vault_key = ctx.accounts.vault.key();
        let vault = &mut ctx.accounts.vault;
        vault.creator = ctx.accounts.authority.key();
        vault.vault_id = vault_id;
        vault.bump = ctx.bumps.vault;
        vault.status = VaultStatus::Setup as u8;
        vault.code_len = p.code_len;
        vault.symbols = p.symbols;
        vault.seed_lamports = p.seed_lamports;
        vault.guess_fee = p.guess_fee;
        vault.fee_step = p.fee_step;
        vault.creator_bps = p.creator_bps;
        vault.consolation_bps = p.consolation_bps;
        vault.duration_secs = p.duration_secs;
        vault.created_at = Clock::get()?.unix_timestamp;

        let secret = &mut ctx.accounts.secret;
        secret.vault = vault_key;
        secret.bump = ctx.bumps.secret;
        Ok(())
    }

    /// Base. Hands the vault and its secret to the TEE validator (pinned via remaining_accounts[0]).
    pub fn delegate_vault(ctx: Context<DelegateVault>, vault_id: u64) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        let creator = ctx.accounts.authority.key();
        let vault_key = ctx.accounts.vault.key();
        ctx.accounts.delegate_vault(
            &ctx.accounts.authority,
            &[VAULT_SEED, creator.as_ref(), &vault_id.to_le_bytes()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        ctx.accounts.delegate_secret(
            &ctx.accounts.authority,
            &[SECRET_SEED, vault_key.as_ref()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// Base. Takes a wallet's guess credit and opens its seat. Works while the vault is already
    /// delegated: the vault's static settings are read from its (stale but intact) base copy.
    /// Send `delegate_seat` in the same transaction.
    pub fn join_vault(ctx: Context<JoinVault>, session_signer: Pubkey, deposit_lamports: u64) -> Result<()> {
        let vault_info = ctx.accounts.vault.to_account_info();
        require!(
            vault_info.owner == &crate::ID || vault_info.owner == &ephemeral_rollups_sdk::id(),
            HeistError::BadVault
        );
        let guess_fee = {
            let data = vault_info.try_borrow_data()?;
            let mut bytes: &[u8] = &data;
            Vault::try_deserialize(&mut bytes)?.guess_fee
        };
        require!(deposit_lamports >= guess_fee, HeistError::DepositTooSmall);

        let sys = ctx.accounts.system_program.key();
        let from = ctx.accounts.player.to_account_info();
        transfer(
            CpiContext::new(sys, Transfer { from: from.clone(), to: ctx.accounts.seat.to_account_info() }),
            deposit_lamports.checked_add(permission_rent(1)).ok_or(HeistError::Overflow)?,
        )?;
        transfer(
            CpiContext::new(sys, Transfer { from, to: ctx.accounts.session.to_account_info() }),
            SESSION_TOPUP,
        )?;

        let seat = &mut ctx.accounts.seat;
        seat.vault = vault_info.key();
        seat.player = ctx.accounts.player.key();
        seat.session = session_signer;
        seat.bump = ctx.bumps.seat;
        seat.index = NOT_SEATED;
        seat.deposited = deposit_lamports;
        Ok(())
    }

    /// Base. Hands a seat to the TEE validator (pinned via remaining_accounts[0]).
    pub fn delegate_seat(ctx: Context<DelegateSeat>) -> Result<()> {
        let vault_key = ctx.accounts.vault.key();
        let player = ctx.accounts.payer.key();
        ctx.accounts.delegate_seat(
            &ctx.accounts.payer,
            &[SEAT_SEED, vault_key.as_ref(), player.as_ref()],
            DelegateConfig { validator: ctx.remaining_accounts.first().map(|a| a.key()), ..Default::default() },
        )?;
        Ok(())
    }

    /// Base. Gives back a seat that never joined a vault's roster (it was never delegated, or it
    /// was pulled out with `exit_seat`). Registered seats are refunded by `settle_vault` instead.
    pub fn close_seat(ctx: Context<CloseSeat>) -> Result<()> {
        require!(!ctx.accounts.seat.registered, HeistError::SeatInUse);
        Ok(())
    }

    /// Base. Once the vault is final and back on the base layer: sweeps every fee into the vault,
    /// pays out the pot, refunds each seat's unspent credit and closes the seats and the secret.
    /// remaining_accounts: every registered seat in roster order, then each seat's wallet.
    pub fn settle_vault<'info>(ctx: Context<'info, SettleVault<'info>>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let status = vault.status().ok_or(HeistError::BadStatus)?;
        require!(status.is_final(), HeistError::NotFinal);
        require!(!vault.settled, HeistError::AlreadySettled);

        let n = vault.seat_count as usize;
        require!(ctx.remaining_accounts.len() == 2 * n, HeistError::BadSeat);
        let (seats, wallets) = ctx.remaining_accounts.split_at(n);
        let vault_info = vault.to_account_info();
        let vault_key = vault.key();

        // 1. Sweep each seat's spent credit into the vault, refund the rest, close the seat.
        let mut swept = 0u64;
        for i in 0..n {
            let seat: Account<'info, Seat> = Account::try_from(&seats[i])?;
            require_keys_eq!(seat.key(), vault.seats[i], HeistError::BadSeat);
            require!(seat.vault == vault_key, HeistError::BadSeat);
            require_keys_eq!(wallets[i].key(), seat.player, HeistError::BadSeat);
            swept = swept.checked_add(seat.spent).ok_or(HeistError::Overflow)?;
            seats[i].sub_lamports(seat.spent)?;
            vault_info.add_lamports(seat.spent)?;
            let rest = seats[i].lamports();
            seats[i].sub_lamports(rest)?;
            wallets[i].add_lamports(rest)?;
            seats[i].resize(0)?;
            seats[i].assign(&system_program::ID);
        }
        require!(swept == vault.fees, HeistError::FeesMismatch);

        // 2. Split the pot.
        let closest = (vault.guesses > 0 && vault.best_black > 0).then_some(vault.best_by);
        let split = payout::payouts(status, vault.seed_lamports, vault.fees, vault.creator_bps, vault.consolation_bps, closest.is_some())
            .ok_or(HeistError::Overflow)?;
        let rent_min = Rent::get()?.minimum_balance(vault_info.data_len());
        require!(vault_info.lamports() >= rent_min.saturating_add(split.total().ok_or(HeistError::Overflow)?), HeistError::FeesMismatch);

        for w in wallets {
            let mut owed = 0u64;
            if status == VaultStatus::Cracked && w.key() == vault.winner {
                owed = owed.checked_add(split.winner).ok_or(HeistError::Overflow)?;
            }
            if Some(w.key()) == closest {
                owed = owed.checked_add(split.consolation).ok_or(HeistError::Overflow)?;
            }
            if owed > 0 {
                vault_info.sub_lamports(owed)?;
                w.add_lamports(owed)?;
            }
        }
        // Whatever is left above rent (the creator's share, plus any rent that came back) goes to them.
        let to_creator = vault_info.lamports().checked_sub(rent_min).ok_or(HeistError::Overflow)?;
        vault_info.sub_lamports(to_creator)?;
        ctx.accounts.creator.add_lamports(to_creator)?;

        vault.settled = true;
        emit!(VaultSettled {
            vault: vault_key,
            status: vault.status,
            winner: vault.winner,
            closest: closest.unwrap_or_default(),
            fees: vault.fees,
            to_winner: split.winner,
            to_creator,
            to_closest: split.consolation,
        });
        Ok(())
    }

    // ---------------------------------------------------------------- rollup: setup

    /// ER. Gives the vault a public permission so every authenticated TEE client can read the pot.
    /// Idempotent; anyone can call it (no caller-chosen arguments).
    pub fn init_vault_permission(ctx: Context<InitVaultPermission>) -> Result<()> {
        if !ctx.accounts.permission.data_is_empty() {
            return Ok(());
        }
        let vault = &ctx.accounts.vault;
        CreateEphemeralPermissionCpi {
            payer: vault.to_account_info(),
            permissioned_account: vault.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs { is_private: false, members: vec![] },
        }
        .invoke_signed(&[&[VAULT_SEED, vault.creator.as_ref(), &vault.vault_id.to_le_bytes(), &[vault.bump]]])?;
        Ok(())
    }

    /// ER. Locks the secret: private, with NO members. Must exist before `request_secret`, so the
    /// code can never land in an account that anyone could read. Idempotent; anyone can call it.
    pub fn init_secret_permission(ctx: Context<InitSecretPermission>) -> Result<()> {
        if !ctx.accounts.permission.data_is_empty() {
            return Ok(());
        }
        let secret = &ctx.accounts.secret;
        CreateEphemeralPermissionCpi {
            payer: secret.to_account_info(),
            permissioned_account: secret.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs { is_private: true, members: vec![] },
        }
        .invoke_signed(&[&[SECRET_SEED, secret.vault.as_ref(), &[secret.bump]]])?;
        Ok(())
    }

    /// ER. Asks the VRF oracle for the code. Refuses to run until the secret's permission exists.
    pub fn request_secret(ctx: Context<RequestSecret>) -> Result<()> {
        require!(!ctx.accounts.secret_permission.data_is_empty(), HeistError::SecretNotLocked);
        let vault_key = ctx.accounts.vault.key();
        let secret_key = ctx.accounts.secret.key();
        {
            let vault = &mut ctx.accounts.vault;
            require!(vault.status == VaultStatus::Setup as u8, HeistError::NotSetup);
            require!(!vault.vrf_requested, HeistError::AlreadyRequested);
            vault.vrf_requested = true;
            vault.vrf_requested_at = Clock::get()?.unix_timestamp;
        }
        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: instruction::CallbackSecret::DISCRIMINATOR.to_vec(),
                caller_seed: Clock::get()?.slot.to_le_bytes().repeat(4).try_into().unwrap(),
                accounts_metas: Some(vec![
                    SerializableAccountMeta { pubkey: vault_key, is_signer: false, is_writable: true },
                    SerializableAccountMeta { pubkey: secret_key, is_signer: false, is_writable: true },
                ]),
                callback_args: None,
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF callback. Writes the code into the private Secret and opens the LOBBY. The clock does not
    /// run yet: friends join, then the host calls `start_game`.
    pub fn callback_secret(ctx: Context<CallbackSecret>, randomness: [u8; 32]) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let secret = &mut ctx.accounts.secret;
        require!(vault.status == VaultStatus::Setup as u8 && !secret.ready, HeistError::NotSetup);
        secret.code = scoring::code_from_randomness(&randomness, vault.code_len as usize, vault.symbols);
        secret.ready = true;
        vault.status = VaultStatus::Lobby as u8;
        vault.expires_at = Clock::get()?.unix_timestamp.saturating_add(LOBBY_TIMEOUT_SECS);
        Ok(())
    }

    /// ER. The host (the creator's wallet) starts the game: guessing opens and the clock runs for
    /// `duration_secs` from now. Only possible while the lobby is still open.
    pub fn start_game(ctx: Context<HostAction>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        require!(vault.status == VaultStatus::Lobby as u8, HeistError::NotLobby);
        let now = Clock::get()?.unix_timestamp;
        require!(now < vault.expires_at, HeistError::LobbyOver);
        vault.status = VaultStatus::Active as u8;
        vault.expires_at = now.saturating_add(vault.duration_secs as i64);
        Ok(())
    }

    /// ER. Calls off a game that has not started: while the vault is opening (Setup) or waiting in
    /// the lobby. The host any time; anyone once the VRF has been silent or
    /// the lobby has timed out (see `expire_vault`). Every seat and the seed are refunded at settlement.
    pub fn abort_vault(ctx: Context<HostAction>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        require!(
            matches!(vault.status(), Some(VaultStatus::Setup) | Some(VaultStatus::Lobby)),
            HeistError::NotSetup
        );
        vault.status = VaultStatus::Aborted as u8;
        Ok(())
    }

    // ---------------------------------------------------------------- rollup: play

    /// ER. Makes a seat's feedback private: only its session key can read it through the TEE.
    /// Idempotent; paid from the rent the seat was pre-funded with at join.
    pub fn init_seat_permission(ctx: Context<InitSeatPermission>) -> Result<()> {
        if !ctx.accounts.permission.data_is_empty() {
            return Ok(());
        }
        let seat = &ctx.accounts.seat;
        CreateEphemeralPermissionCpi {
            payer: seat.to_account_info(),
            permissioned_account: seat.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![Member { flags: AUTHORITY_FLAG | TX_LOGS_FLAG, pubkey: seat.session }],
            },
        }
        .invoke_signed(&[&[SEAT_SEED, seat.vault.as_ref(), seat.player.as_ref(), &[seat.bump]]])?;
        Ok(())
    }

    /// ER. Adds a delegated seat to the vault's roster. Signed by the seat's session key.
    pub fn register_seat(ctx: Context<RegisterSeat>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let seat = &mut ctx.accounts.seat;
        let status = vault.status().ok_or(HeistError::BadStatus)?;
        require!(matches!(status, VaultStatus::Setup | VaultStatus::Lobby | VaultStatus::Active), HeistError::NotActive);
        if status == VaultStatus::Active {
            require!(Clock::get()?.unix_timestamp < vault.expires_at, HeistError::TimeUp);
        }
        require!(!seat.registered, HeistError::AlreadySeated);
        require!((vault.seat_count as usize) < MAX_SEATS, HeistError::VaultFull);
        require!(seat.deposited >= vault.guess_fee, HeistError::DepositTooSmall);
        let slot = vault.seat_count as usize;
        vault.seats[slot] = seat.key();
        vault.seat_count += 1;
        seat.registered = true;
        seat.index = slot as u8;
        Ok(())
    }

    /// ER. One paid guess. Pays `fee_for(guesses so far)` from the seat's credit, scores the guess
    /// against the secret inside the TEE, and writes the black/white feedback to the seat's private
    /// history. The vault only learns the guess count and the best black-peg score so far.
    pub fn submit_guess(ctx: Context<SubmitGuess>, guess: [u8; MAX_CODE]) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let seat = &mut ctx.accounts.seat;
        let secret = &ctx.accounts.secret;
        let clock = Clock::get()?;

        require!(vault.status == VaultStatus::Active as u8 && secret.ready, HeistError::NotActive);
        require!(clock.unix_timestamp < vault.expires_at, HeistError::TimeUp);
        require!(seat.registered, HeistError::NotSeated);
        require!(
            seat.guesses == 0 || clock.slot >= seat.last_guess_slot.saturating_add(GUESS_COOLDOWN_SLOTS),
            HeistError::Cooldown
        );
        let len = vault.code_len as usize;
        require!(scoring::guess_is_valid(&guess, len, vault.symbols), HeistError::BadGuess);

        let fee = vault.fee_for(seat.guesses).ok_or(HeistError::Overflow)?;
        require!(seat.credit_left() >= fee, HeistError::InsufficientCredit);
        seat.spent = seat.spent.checked_add(fee).ok_or(HeistError::Overflow)?;
        vault.fees = vault.fees.checked_add(fee).ok_or(HeistError::Overflow)?;

        let (black, white) = scoring::score(&secret.code, &guess, len);
        let head = seat.history_head as usize % HISTORY;
        seat.history[head] = GuessRecord { guess, black, white };
        seat.history_head = ((head + 1) % HISTORY) as u8;
        seat.guesses = seat.guesses.saturating_add(1);
        seat.last_guess_slot = clock.slot;
        vault.guesses = vault.guesses.saturating_add(1);

        if black > vault.best_black {
            vault.best_black = black;
            vault.best_by = seat.player;
        }
        if black as usize == len {
            vault.status = VaultStatus::Cracked as u8;
            vault.winner = seat.player;
            vault.revealed = secret.code;
        }
        Ok(())
    }

    /// ER. Closes a vault whose time is up (Active past `expires_at`), whose VRF never answered
    /// (Setup, SETUP_TIMEOUT_SECS after the request), or whose host never pressed Start (Lobby past
    /// its deadline: the game is called off and everyone is refunded). Needs no signer, so the
    /// rollup's scheduler can call it. Calling it when nothing is due is a harmless no-op.
    pub fn expire_vault(ctx: Context<ExpireVault>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let now = Clock::get()?.unix_timestamp;
        match vault.status() {
            Some(VaultStatus::Active) if now >= vault.expires_at => vault.status = VaultStatus::Expired as u8,
            Some(VaultStatus::Lobby) if now >= vault.expires_at => vault.status = VaultStatus::Aborted as u8,
            Some(VaultStatus::Setup)
                if vault.vrf_requested && now >= vault.vrf_requested_at.saturating_add(SETUP_TIMEOUT_SECS) =>
            {
                vault.status = VaultStatus::Aborted as u8
            }
            _ => {}
        }
        Ok(())
    }

    /// ER. Hands the clock to the rollup's own scheduler: a crank that calls `expire_vault` every
    /// second until just after the vault's deadline, so an expired vault closes with nobody online.
    /// Anyone can schedule it once the vault is Active.
    ///
    /// The scheduled instruction carries no signer, which is what both the 1.x scheduler and the
    /// 2.0 (Hydra) one accept. On 2.0 a `hydra-cranker` must be running for it to fire; until it
    /// is confirmed for the target rollup, treat the crank as a bonus and keep clients calling
    /// `expire_vault` themselves.
    pub fn schedule_expiry<'info>(ctx: Context<'info, ScheduleExpiry<'info>>) -> Result<()> {
        let vault_key = ctx.accounts.vault.key();
        let (now, expires_at) = {
            let vault = &mut ctx.accounts.vault;
            require!(vault.status == VaultStatus::Active as u8, HeistError::NotActive);
            require!(!vault.expiry_scheduled, HeistError::AlreadyScheduled);
            vault.expiry_scheduled = true;
            (Clock::get()?.unix_timestamp, vault.expires_at)
        };
        let tick = anchor_lang::solana_program::instruction::Instruction {
            program_id: crate::ID,
            accounts: vec![AccountMeta::new(vault_key, false)],
            data: anchor_lang::InstructionData::data(&crate::instruction::ExpireVault {}),
        };
        let iterations = (expires_at.saturating_sub(now) * 1000 / EXPIRY_CRANK_MILLIS).max(0) + 5;
        let mut id = [0u8; 8];
        id.copy_from_slice(&vault_key.to_bytes()[..8]);
        let task_id = i64::from_le_bytes(id) & i64::MAX;
        let accs: &'info ScheduleExpiry<'info> = ctx.accounts;
        #[allow(deprecated)]
        ephemeral_rollups_sdk::crank::ScheduleCrankCpi {
            payer: accs.payer.as_ref(),
            magic_program: accs.magic_program.as_ref(),
            instruction_accounts: &[],
            args: ephemeral_rollups_sdk::crank::ScheduleTaskArgs {
                task_id,
                execution_interval_millis: EXPIRY_CRANK_MILLIS,
                iterations,
                instructions: vec![tick],
            },
        }
        .invoke()?;
        Ok(())
    }

    /// ER. Pulls a seat that was never registered back to the base layer, so its credit can be
    /// reclaimed with `close_seat`. Signed by the seat's session key.
    pub fn exit_seat(ctx: Context<ExitSeat>) -> Result<()> {
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.seat.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// ER. Once the vault is final: commits and undelegates it, its secret (now safe to publish)
    /// and every registered seat. Anyone can call it.
    /// remaining_accounts: every registered seat in roster order.
    pub fn end_vault<'info>(ctx: Context<'info, EndVault<'info>>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let status = vault.status().ok_or(HeistError::BadStatus)?;
        require!(status.is_final(), HeistError::NotFinal);
        let n = vault.seat_count as usize;
        require!(ctx.remaining_accounts.len() == n, HeistError::BadSeat);
        for (i, seat) in ctx.remaining_accounts.iter().enumerate() {
            require_keys_eq!(seat.key(), vault.seats[i], HeistError::BadSeat);
        }
        // An uncracked vault reveals its code now, for anyone to audit the VRF's pick.
        if status != VaultStatus::Cracked && ctx.accounts.secret.ready {
            vault.revealed = ctx.accounts.secret.code;
        }
        vault.exit(&crate::ID)?;
        let mut to_commit = vec![vault.to_account_info(), ctx.accounts.secret.to_account_info()];
        to_commit.extend(ctx.remaining_accounts.iter().cloned());
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&to_commit)
        .build_and_invoke()?;
        Ok(())
    }
}

#[event]
pub struct VaultSettled {
    pub vault: Pubkey,
    pub status: u8,
    pub winner: Pubkey,
    pub closest: Pubkey,
    pub fees: u64,
    pub to_winner: u64,
    pub to_creator: u64,
    pub to_closest: u64,
}

// -------------------------------------------------------------------- account contexts

#[derive(Accounts)]
#[instruction(vault_id: u64)]
pub struct CreateVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + Vault::INIT_SPACE,
        seeds = [VAULT_SEED, authority.key().as_ref(), &vault_id.to_le_bytes()],
        bump
    )]
    pub vault: Account<'info, Vault>,
    #[account(
        init,
        payer = authority,
        space = 8 + Secret::INIT_SPACE,
        seeds = [SECRET_SEED, vault.key().as_ref()],
        bump
    )]
    pub secret: Account<'info, Secret>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(vault_id: u64)]
pub struct DelegateVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: the vault PDA being delegated; seeds pin it to this creator + id.
    #[account(mut, del, seeds = [VAULT_SEED, authority.key().as_ref(), &vault_id.to_le_bytes()], bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: the secret PDA being delegated; seeds pin it to the vault.
    #[account(mut, del, seeds = [SECRET_SEED, vault.key().as_ref()], bump)]
    pub secret: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(session_signer: Pubkey)]
pub struct JoinVault<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    /// CHECK: owner and discriminator are checked in the handler; the vault may already be
    /// delegated, so it cannot be an `Account<Vault>` here.
    pub vault: UncheckedAccount<'info>,
    /// CHECK: the session key being registered; only receives the fee top-up.
    #[account(mut, address = session_signer)]
    pub session: UncheckedAccount<'info>,
    #[account(
        init,
        payer = player,
        space = 8 + Seat::INIT_SPACE,
        seeds = [SEAT_SEED, vault.key().as_ref(), player.key().as_ref()],
        bump
    )]
    pub seat: Account<'info, Seat>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateSeat<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: only used to derive the seat's address.
    pub vault: UncheckedAccount<'info>,
    /// CHECK: the seat PDA being delegated; seeds pin it to this vault + wallet.
    #[account(mut, del, seeds = [SEAT_SEED, vault.key().as_ref(), payer.key().as_ref()], bump)]
    pub seat: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseSeat<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, close = player, has_one = player)]
    pub seat: Account<'info, Seat>,
}

#[derive(Accounts)]
pub struct SettleVault<'info> {
    /// Anyone can trigger settlement.
    pub caller: Signer<'info>,
    #[account(
        mut,
        seeds = [VAULT_SEED, vault.creator.as_ref(), &vault.vault_id.to_le_bytes()],
        bump = vault.bump,
        has_one = creator
    )]
    pub vault: Account<'info, Vault>,
    #[account(mut, close = creator, has_one = vault)]
    pub secret: Account<'info, Secret>,
    #[account(mut)]
    pub creator: SystemAccount<'info>,
}

#[derive(Accounts)]
pub struct InitVaultPermission<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    /// CHECK: created by the permission program; seeds match its layout.
    #[account(mut, seeds = [PERMISSION_SEED, vault.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by the magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct InitSecretPermission<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub secret: Account<'info, Secret>,
    /// CHECK: created by the permission program; seeds match its layout.
    #[account(mut, seeds = [PERMISSION_SEED, secret.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by the magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestSecret<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    #[account(has_one = vault)]
    pub secret: Account<'info, Secret>,
    /// CHECK: must already exist: proves the secret is locked before the code is written.
    #[account(seeds = [PERMISSION_SEED, secret.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub secret_permission: UncheckedAccount<'info>,
    /// CHECK: validated by the VRF program.
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}

// We declare `vrf_program_identity` ourselves. Left to `#[vrf_callback]`, the SDK 0.18 macro puts
// `scoped_vrf_identity_const(&crate::ID)` inside the `address` constraint, which evaluates the
// software PDA derivation at runtime and burns ~200k CU. A `const` item forces compile time.
#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackSecret<'info> {
    #[account(address = VRF_CALLBACK_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    #[account(mut, has_one = vault)]
    pub secret: Account<'info, Secret>,
}

/// Start or call off a game: only the creator's wallet (the host) may.
#[derive(Accounts)]
pub struct HostAction<'info> {
    pub creator: Signer<'info>,
    #[account(mut, has_one = creator @ HeistError::NotHost)]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct InitSeatPermission<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub seat: Account<'info, Seat>,
    /// CHECK: created by the permission program; seeds match its layout.
    #[account(mut, seeds = [PERMISSION_SEED, seat.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by the magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct RegisterSeat<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    #[account(
        mut,
        has_one = vault,
        constraint = seat.session == signer.key() @ HeistError::UnknownSigner
    )]
    pub seat: Account<'info, Seat>,
}

#[derive(Accounts)]
pub struct SubmitGuess<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    #[account(has_one = vault)]
    pub secret: Account<'info, Secret>,
    #[account(
        mut,
        has_one = vault,
        constraint = seat.session == signer.key() @ HeistError::UnknownSigner
    )]
    pub seat: Account<'info, Seat>,
}

#[derive(Accounts)]
pub struct ExpireVault<'info> {
    #[account(mut)]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct ScheduleExpiry<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    /// CHECK: the Magic program (address-checked).
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct ExitSeat<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        constraint = seat.session == payer.key() @ HeistError::UnknownSigner,
        constraint = !seat.registered @ HeistError::SeatInUse
    )]
    pub seat: Account<'info, Seat>,
}

#[commit]
#[derive(Accounts)]
pub struct EndVault<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub vault: Account<'info, Vault>,
    #[account(mut, has_one = vault)]
    pub secret: Account<'info, Secret>,
}

#[error_code]
pub enum HeistError {
    #[msg("Vault parameters are out of range")]
    BadParams,
    #[msg("That code space is too small: a bot would crack it for free")]
    TooEasy,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Not a vault of this program")]
    BadVault,
    #[msg("Deposit must cover at least one guess")]
    DepositTooSmall,
    #[msg("Signer is not this seat's session key")]
    UnknownSigner,
    #[msg("Vault is not accepting guesses")]
    NotActive,
    #[msg("Vault has already opened or closed")]
    NotSetup,
    #[msg("The vault's clock has run out")]
    TimeUp,
    #[msg("Seat is not on the vault's roster")]
    NotSeated,
    #[msg("Seat is already on the roster")]
    AlreadySeated,
    #[msg("Seat is on a roster; it settles with the vault")]
    SeatInUse,
    #[msg("Vault roster is full")]
    VaultFull,
    #[msg("Wait a moment between guesses")]
    Cooldown,
    #[msg("Guess has a symbol out of range or a dirty tail")]
    BadGuess,
    #[msg("Not enough prepaid credit for this guess")]
    InsufficientCredit,
    #[msg("Unknown vault status")]
    BadStatus,
    #[msg("Vault is not final yet")]
    NotFinal,
    #[msg("Vault is already settled")]
    AlreadySettled,
    #[msg("Seat account does not match the roster")]
    BadSeat,
    #[msg("Fee accounting does not match the pot")]
    FeesMismatch,
    #[msg("The secret has no permission yet; lock it before requesting randomness")]
    SecretNotLocked,
    #[msg("Randomness already requested")]
    AlreadyRequested,
    #[msg("Expiry crank already scheduled")]
    AlreadyScheduled,
    #[msg("The game is not waiting in the lobby")]
    NotLobby,
    #[msg("The lobby timed out before the host started the game")]
    LobbyOver,
    #[msg("Only the host can start or call off this game")]
    NotHost,
}
