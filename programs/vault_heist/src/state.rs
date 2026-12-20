use anchor_lang::prelude::*;

/// Longest code and largest symbol alphabet a vault can use.
pub const MAX_CODE: usize = 8;
pub const MIN_CODE: u8 = 3;
pub const MAX_SYMBOLS: u8 = 16;
pub const MIN_SYMBOLS: u8 = 4;
/// A "crew": at most this many wallets can guess at one vault. Settlement walks every seat in one
/// base-layer transaction, so this is bounded by transaction size, not by the rollup.
pub const MAX_SEATS: usize = 8;
/// Feedback rows kept per seat (a ring: the oldest is overwritten).
pub const HISTORY: usize = 16;

pub const MIN_DURATION_SECS: u32 = 60;
pub const MAX_DURATION_SECS: u32 = 86_400;
/// Creator's cut of the fees when the vault is cracked, at most 30%.
pub const MAX_CREATOR_BPS: u16 = 3_000;
/// Share of the fees paid to the closest guesser when nobody cracks it, at most 50%.
pub const MAX_CONSOLATION_BPS: u16 = 5_000;
pub const BPS: u64 = 10_000;

/// Lamports moved from the wallet to the session key at join, for rollup fees.
pub const SESSION_TOPUP: u64 = 4_000_000;
/// ER slots are ~11ms on devnet: 36 slots is ~400ms between one seat's guesses.
pub const GUESS_COOLDOWN_SLOTS: u64 = 36;
/// If the VRF has not answered this long after it was requested, anyone can abort the vault.
pub const SETUP_TIMEOUT_SECS: i64 = 180;
/// How long a lobby waits for the host to press Start. After this anyone can call the game off,
/// and every seat gets its credit back, so a vanished host can never trap a player's money.
pub const LOBBY_TIMEOUT_SECS: i64 = 3_600;

pub const NOT_SEATED: u8 = u8::MAX;

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum VaultStatus {
    /// Created and delegated; the secret does not exist yet.
    Setup = 0,
    /// The VRF wrote the secret inside the TEE. Guesses cost money.
    Active = 1,
    /// Someone matched the code. `winner` and `revealed` are set.
    Cracked = 2,
    /// The clock ran out. Nobody cracked it.
    Expired = 3,
    /// The vault never opened (VRF failed or the creator called it off).
    Aborted = 4,
    /// The secret exists but the clock has not started: players join, the host presses Start.
    /// `expires_at` holds the lobby deadline until then. Appended so older values keep their meaning.
    Lobby = 5,
}

impl VaultStatus {
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::Setup),
            1 => Some(Self::Active),
            2 => Some(Self::Cracked),
            3 => Some(Self::Expired),
            4 => Some(Self::Aborted),
            5 => Some(Self::Lobby),
            _ => None,
        }
    }

    pub fn is_final(self) -> bool {
        matches!(self, Self::Cracked | Self::Expired | Self::Aborted)
    }
}

/// The public face of a heist: pot, clock, and how close anyone has got. Never the secret.
#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub creator: Pubkey,
    pub vault_id: u64,
    pub bump: u8,
    pub status: u8,
    pub code_len: u8,
    pub symbols: u8,
    /// Creator's stake, held in this account from creation.
    pub seed_lamports: u64,
    /// Price of a seat's first guess; each later guess costs `fee_step` more than the one before.
    pub guess_fee: u64,
    pub fee_step: u64,
    pub creator_bps: u16,
    pub consolation_bps: u16,
    pub duration_secs: u32,
    pub created_at: i64,
    /// While Active: when guessing closes (set by `start_game`). While in the Lobby: the deadline
    /// after which anyone may call the game off.
    pub expires_at: i64,
    pub vrf_requested: bool,
    pub vrf_requested_at: i64,
    pub expiry_scheduled: bool,
    /// Sum of every fee paid. Lives in the seats until settlement; the pot is `seed + fees`.
    pub fees: u64,
    pub guesses: u32,
    /// Highest black-peg count anyone has reached, and who got there first.
    pub best_black: u8,
    pub best_by: Pubkey,
    pub winner: Pubkey,
    /// The code, copied here only once the vault is final.
    pub revealed: [u8; MAX_CODE],
    pub seat_count: u8,
    pub seats: [Pubkey; MAX_SEATS],
    pub settled: bool,
}

impl Vault {
    pub fn status(&self) -> Option<VaultStatus> {
        VaultStatus::from_u8(self.status)
    }

    /// What the next guess costs a seat that has already made `guesses_made`.
    pub fn fee_for(&self, guesses_made: u32) -> Option<u64> {
        self.guess_fee.checked_add(self.fee_step.checked_mul(guesses_made as u64)?)
    }

    pub fn pot(&self) -> u64 {
        self.seed_lamports.saturating_add(self.fees)
    }
}

/// The secret code. Delegated to the TEE with a private permission and **no members**, so no
/// wallet, session key, or the creator can read it. Only the program (running inside the TEE) does.
#[account]
#[derive(InitSpace)]
pub struct Secret {
    pub vault: Pubkey,
    pub bump: u8,
    pub ready: bool,
    pub code: [u8; MAX_CODE],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct GuessRecord {
    pub guess: [u8; MAX_CODE],
    pub black: u8,
    pub white: u8,
}

/// One wallet's place in one vault: its prepaid guess credit and its private feedback.
/// Delegated to the TEE; readable only by the wallet's session key.
#[account]
#[derive(InitSpace)]
pub struct Seat {
    pub vault: Pubkey,
    pub player: Pubkey,
    /// Browser key that signs guesses inside the rollup.
    pub session: Pubkey,
    pub bump: u8,
    pub registered: bool,
    /// Index in `Vault.seats`, or NOT_SEATED.
    pub index: u8,
    /// Credit the wallet prepaid on the base layer. Refunded at settlement, minus `spent`.
    pub deposited: u64,
    pub spent: u64,
    pub guesses: u32,
    pub last_guess_slot: u64,
    pub history_head: u8,
    pub history: [GuessRecord; HISTORY],
}

impl Seat {
    pub fn credit_left(&self) -> u64 {
        self.deposited.saturating_sub(self.spent)
    }
}
