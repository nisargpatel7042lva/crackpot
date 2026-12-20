//! End-to-end heists in MagicSVM: base ledger + rollup + VRF stand-in + permission program.
//!
//! The VRF is pinned (`set_vrf_randomness`) so every test knows the secret and can crack it, or
//! deliberately miss it. Reads go through `set_authorized_user` to prove who can see what.

use {
    anchor_lang::{prelude::Pubkey, system_program, AccountDeserialize, Id},
    ephemeral_rollups_sdk::{
        access_control::structs::EphemeralPermission,
        consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    },
    magicsvm::{MagicSVM, TransactionTarget::{self, Base, Ephemeral}},
    solana_clock::Clock,
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_signer::Signer,
    test_utils::{
        as_address, as_pubkey, boot, client_ix, delegate_buffer_pda_from_delegated_account_and_owner_program,
        delegation_metadata_pda_from_delegated_account, delegation_record_pda_from_delegated_account, is_delegated,
        program_id_from_idl, send_ixs, sign_tx, DelegationProgram, MagicProgram, MAGIC_CONTEXT_ID,
    },
    vault_heist::{
        accounts as acc, instruction as ixs,
        state::{
            Seat, Vault, VaultStatus, GUESS_COOLDOWN_SLOTS, LOBBY_TIMEOUT_SECS, MAX_CODE, MAX_SEATS, NOT_SEATED,
            SESSION_TOPUP,
        },
        HeistError, VaultParams, SEAT_SEED, SECRET_SEED, VAULT_SEED,
    },
};

const VRF_PROGRAM_ID: Pubkey = Pubkey::from_str_const("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_EPHEMERAL_QUEUE: Pubkey = Pubkey::from_str_const("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const SLOT_HASHES: Pubkey = Pubkey::from_str_const("SysvarS1otHashes111111111111111111111111111");

const T0: i64 = 1_800_000_000;
const SEED: u64 = LAMPORTS_PER_SOL;
const FEE: u64 = LAMPORTS_PER_SOL / 100;
const DEPOSIT: u64 = LAMPORTS_PER_SOL / 10;
const DURATION: u32 = 300;
const CREATOR_BPS: u16 = 1_000;
const CONSOLATION_BPS: u16 = 3_000;
/// Rent for a seat or the secret, which settlement hands back along with any unspent credit.
const RENT_SLACK: u64 = LAMPORTS_PER_SOL / 100;

/// The code every test vault uses: 4 positions over 6 symbols (1296 combinations).
const CODE: [u8; 4] = [0, 1, 2, 3];

fn params() -> VaultParams {
    VaultParams {
        code_len: 4,
        symbols: 6,
        seed_lamports: SEED,
        guess_fee: FEE,
        fee_step: 0,
        creator_bps: CREATOR_BPS,
        consolation_bps: CONSOLATION_BPS,
        duration_secs: DURATION,
    }
}

/// Pads a guess to the fixed on-chain width.
fn g(symbols: &[u8]) -> [u8; MAX_CODE] {
    let mut out = [0u8; MAX_CODE];
    out[..symbols.len()].copy_from_slice(symbols);
    out
}

/// VRF bytes that make `code_from_randomness` return exactly `code`. The program deals the code from
/// a shuffled pool (two bytes per position), so replay the shuffle to find the byte that picks each symbol.
fn randomness_for(code: &[u8], symbols: u8) -> [u8; 32] {
    let n = symbols as usize;
    let mut pool: Vec<u8> = (0..symbols).collect();
    let mut r = [0u8; 32];
    for (i, &c) in code.iter().enumerate() {
        let j = pool.iter().position(|&s| s == c).expect("code symbols are unique and in range");
        assert!(j >= i, "code symbols must be unique");
        let v = (j - i) as u16; // < n - i, so `v % (n - i)` is v
        assert!((v as usize) < n - i);
        r[2 * i..2 * i + 2].copy_from_slice(&v.to_le_bytes());
        pool.swap(i, j);
    }
    r
}

fn ix(program: Pubkey, data: impl anchor_lang::InstructionData, accounts: impl anchor_lang::ToAccountMetas) -> Instruction {
    client_ix(as_address(program), data, accounts)
}

fn pk(k: &Keypair) -> Pubkey {
    as_pubkey(&k.pubkey())
}

fn err_code(e: &str, code: HeistError) -> bool {
    let n: u32 = code.into();
    e.contains(&format!("Custom({n})"))
}

struct Player {
    wallet: Keypair,
    session: Keypair,
    seat: Pubkey,
}

struct World {
    svm: MagicSVM,
    program: Pubkey,
    creator: Keypair,
    vault: Pubkey,
    secret: Pubkey,
    vault_id: u64,
    players: Vec<Player>,
}

impl World {
    /// Boots the ledgers and creates (but does not delegate) a vault.
    fn new() -> Self {
        let creator = Keypair::new();
        let program = as_pubkey(&program_id_from_idl(env!("CARGO_MANIFEST_DIR"), "vault_heist.json"));
        let mut svm = boot(env!("CARGO_MANIFEST_DIR"), "vault_heist", as_address(program), &creator, 10 * LAMPORTS_PER_SOL);
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = T0;
        svm.set_sysvar(&clock);

        let vault_id = 1u64;
        let (vault, _) = Pubkey::find_program_address(&[VAULT_SEED, pk(&creator).as_ref(), &vault_id.to_le_bytes()], &program);
        let (secret, _) = Pubkey::find_program_address(&[SECRET_SEED, vault.as_ref()], &program);
        World { svm, program, creator, vault, secret, vault_id, players: vec![] }
    }

    fn send(&mut self, target: TransactionTarget, signers: &[&Keypair], i: Instruction) -> Result<(), String> {
        let tx = sign_tx(signers, &[i], self.svm.latest_blockhash_for(target));
        let r = self.svm.send_transaction_to(target, tx).map(|_| ()).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs));
        self.svm.expire_blockhash_for(target);
        r
    }

    fn create_vault_with(&mut self, p: VaultParams) -> Result<(), String> {
        let c = self.creator.insecure_clone();
        let i = ix(self.program, ixs::CreateVault { vault_id: self.vault_id, p }, acc::CreateVault {
            authority: pk(&c), vault: self.vault, secret: self.secret, system_program: system_program::ID,
        });
        self.send(Base, &[&c], i)
    }

    fn delegate_vault(&mut self) {
        let c = self.creator.insecure_clone();
        let mut i = ix(self.program, ixs::DelegateVault { vault_id: self.vault_id }, acc::DelegateVault {
            authority: pk(&c),
            buffer_vault: delegate_buffer_pda_from_delegated_account_and_owner_program(&self.vault, &self.program),
            delegation_record_vault: delegation_record_pda_from_delegated_account(&self.vault),
            delegation_metadata_vault: delegation_metadata_pda_from_delegated_account(&self.vault),
            vault: self.vault,
            buffer_secret: delegate_buffer_pda_from_delegated_account_and_owner_program(&self.secret, &self.program),
            delegation_record_secret: delegation_record_pda_from_delegated_account(&self.secret),
            delegation_metadata_secret: delegation_metadata_pda_from_delegated_account(&self.secret),
            secret: self.secret,
            owner_program: self.program,
            delegation_program: DelegationProgram::id(),
            system_program: system_program::ID,
        });
        i.accounts.push(AccountMeta::new_readonly(self.svm.validator_identity(), false));
        send_ixs(&mut self.svm, Base, &[&c], [i], "delegate_vault");
        assert!(is_delegated(&self.svm, &as_address(self.vault)), "vault delegated");
        assert!(is_delegated(&self.svm, &as_address(self.secret)), "secret delegated");
    }

    fn init_vault_permission(&mut self) -> Result<(), String> {
        let c = self.creator.insecure_clone();
        let i = ix(self.program, ixs::InitVaultPermission {}, acc::InitVaultPermission {
            signer: pk(&c), vault: self.vault, permission: EphemeralPermission::find_pda(&self.vault).0,
            permission_program: PERMISSION_PROGRAM_ID, ephemeral_vault: EPHEMERAL_VAULT_ID, magic_program: MAGIC_PROGRAM_ID,
        });
        self.send(Ephemeral, &[&c], i)
    }

    fn init_secret_permission(&mut self) -> Result<(), String> {
        let c = self.creator.insecure_clone();
        let i = ix(self.program, ixs::InitSecretPermission {}, acc::InitSecretPermission {
            signer: pk(&c), secret: self.secret, permission: EphemeralPermission::find_pda(&self.secret).0,
            permission_program: PERMISSION_PROGRAM_ID, ephemeral_vault: EPHEMERAL_VAULT_ID, magic_program: MAGIC_PROGRAM_ID,
        });
        self.send(Ephemeral, &[&c], i)
    }

    fn request_secret(&mut self) -> Result<(), String> {
        let c = self.creator.insecure_clone();
        let (program_identity, _) = Pubkey::find_program_address(&[b"identity"], &self.program);
        let i = ix(self.program, ixs::RequestSecret {}, acc::RequestSecret {
            payer: pk(&c),
            vault: self.vault,
            secret: self.secret,
            secret_permission: EphemeralPermission::find_pda(&self.secret).0,
            oracle_queue: DEFAULT_EPHEMERAL_QUEUE,
            program_identity,
            vrf_program: VRF_PROGRAM_ID,
            slot_hashes: SLOT_HASHES,
            system_program: system_program::ID,
        });
        self.send(Ephemeral, &[&c], i)
    }

    /// create + delegate + lock the secret + VRF, with the oracle answering `code`. Leaves the game in
    /// the LOBBY: the secret exists, the clock does not run.
    fn open_lobby_with(&mut self, p: VaultParams, code: &[u8]) {
        let symbols = p.symbols;
        self.create_vault_with(p).expect("create_vault");
        self.delegate_vault();
        self.init_vault_permission().expect("init_vault_permission");
        self.init_secret_permission().expect("init_secret_permission");
        self.request_secret().expect("request_secret");
        self.svm.set_vrf_randomness(Some(randomness_for(code, symbols)));
        self.advance_slots(1);
        assert_eq!(self.vault_state(Ephemeral).status, VaultStatus::Lobby as u8, "VRF callback opened the lobby");
    }

    fn open_lobby(&mut self) {
        self.open_lobby_with(params(), &CODE);
    }

    /// The lobby, then the host presses Start: guessing is open and the clock runs.
    fn open_with(&mut self, p: VaultParams, code: &[u8]) {
        self.open_lobby_with(p, code);
        let host = self.creator.insecure_clone();
        self.start_as(&host).expect("start_game");
        assert_eq!(self.vault_state(Ephemeral).status, VaultStatus::Active as u8, "the host started the game");
    }

    fn open(&mut self) {
        self.open_with(params(), &CODE);
    }

    fn start_as(&mut self, who: &Keypair) -> Result<(), String> {
        let who = who.insecure_clone();
        let i = ix(self.program, ixs::StartGame {}, acc::HostAction { creator: pk(&who), vault: self.vault });
        self.send(Ephemeral, &[&who], i)
    }

    fn abort_as(&mut self, who: &Keypair) -> Result<(), String> {
        let who = who.insecure_clone();
        let i = ix(self.program, ixs::AbortVault {}, acc::HostAction { creator: pk(&who), vault: self.vault });
        self.send(Ephemeral, &[&who], i)
    }

    fn advance_slots(&mut self, n: u64) {
        let slot = self.svm.get_sysvar::<Clock>().slot;
        for r in self.svm.warp_to_slot(slot + n) {
            r.expect("due work during warp");
        }
    }

    fn warp_seconds(&mut self, secs: i64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp += secs;
        self.svm.set_sysvar(&clock);
    }

    fn vault_state(&self, target: TransactionTarget) -> Vault {
        let data = self.svm.get_account_for(target, &as_address(self.vault)).expect("vault").data;
        Vault::try_deserialize(&mut data.as_slice()).expect("decode Vault")
    }

    fn balance(&self, key: Pubkey) -> u64 {
        self.svm.get_account_for(Base, &as_address(key)).map(|a| a.lamports).unwrap_or(0)
    }

    // ---- players

    /// Base: join_vault + delegate_seat (one tx). Does not touch the rollup.
    fn join_base(&mut self, deposit: u64) -> Result<usize, String> {
        let wallet = Keypair::new();
        let session = Keypair::new();
        self.svm.airdrop(&wallet.pubkey(), LAMPORTS_PER_SOL).unwrap();
        let seat = Pubkey::find_program_address(&[SEAT_SEED, self.vault.as_ref(), pk(&wallet).as_ref()], &self.program).0;
        let join = ix(self.program, ixs::JoinVault { session_signer: pk(&session), deposit_lamports: deposit }, acc::JoinVault {
            player: pk(&wallet), vault: self.vault, session: pk(&session), seat, system_program: system_program::ID,
        });
        let mut delegate = ix(self.program, ixs::DelegateSeat {}, acc::DelegateSeat {
            payer: pk(&wallet),
            vault: self.vault,
            buffer_seat: delegate_buffer_pda_from_delegated_account_and_owner_program(&seat, &self.program),
            delegation_record_seat: delegation_record_pda_from_delegated_account(&seat),
            delegation_metadata_seat: delegation_metadata_pda_from_delegated_account(&seat),
            seat,
            owner_program: self.program,
            delegation_program: DelegationProgram::id(),
            system_program: system_program::ID,
        });
        delegate.accounts.push(AccountMeta::new_readonly(self.svm.validator_identity(), false));
        let tx = sign_tx(&[&wallet], &[join, delegate], self.svm.latest_blockhash_for(Base));
        let r = self.svm.send_transaction_to(Base, tx).map(|_| ()).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs));
        self.svm.expire_blockhash_for(Base);
        r?;
        self.players.push(Player { wallet, session, seat });
        Ok(self.players.len() - 1)
    }

    fn init_seat_permission(&mut self, p: usize) -> Result<(), String> {
        let s = self.players[p].session.insecure_clone();
        let seat = self.players[p].seat;
        let i = ix(self.program, ixs::InitSeatPermission {}, acc::InitSeatPermission {
            signer: pk(&s), seat, permission: EphemeralPermission::find_pda(&seat).0,
            permission_program: PERMISSION_PROGRAM_ID, ephemeral_vault: EPHEMERAL_VAULT_ID, magic_program: MAGIC_PROGRAM_ID,
        });
        self.send(Ephemeral, &[&s], i)
    }

    fn register(&mut self, p: usize) -> Result<(), String> {
        let s = self.players[p].session.insecure_clone();
        let i = ix(self.program, ixs::RegisterSeat {}, acc::RegisterSeat { signer: pk(&s), vault: self.vault, seat: self.players[p].seat });
        self.send(Ephemeral, &[&s], i)
    }

    /// Full join: base, then permission + roster on the rollup.
    fn join(&mut self, deposit: u64) -> usize {
        let p = self.join_base(deposit).expect("join_vault + delegate_seat");
        self.init_seat_permission(p).expect("init_seat_permission");
        self.register(p).expect("register_seat");
        p
    }

    fn guess(&mut self, p: usize, guess: [u8; MAX_CODE]) -> Result<(), String> {
        let s = self.players[p].session.insecure_clone();
        let i = ix(self.program, ixs::SubmitGuess { guess }, acc::SubmitGuess {
            signer: pk(&s), vault: self.vault, secret: self.secret, seat: self.players[p].seat,
        });
        self.send(Ephemeral, &[&s], i)
    }

    /// A guess, then the cooldown, so the next one from the same seat is allowed.
    fn guess_and_wait(&mut self, p: usize, guess: [u8; MAX_CODE]) {
        self.guess(p, guess).expect("guess");
        self.advance_slots(GUESS_COOLDOWN_SLOTS);
    }

    fn seat_as(&mut self, reader: Option<Keypair>, p: usize) -> Option<Seat> {
        self.svm.set_authorized_user(reader.map(|k| k.pubkey()));
        let acct = self.svm.get_account_for(Ephemeral, &as_address(self.players[p].seat));
        self.svm.set_authorized_user(None);
        acct.map(|a| Seat::try_deserialize(&mut a.data.as_slice()).expect("decode Seat"))
    }

    // ---- closing

    fn expire(&mut self) -> Result<(), String> {
        let c = self.creator.insecure_clone();
        let i = ix(self.program, ixs::ExpireVault {}, acc::ExpireVault { vault: self.vault });
        self.send(Ephemeral, &[&c], i)
    }

    fn end_vault(&mut self) -> Result<(), String> {
        let c = self.creator.insecure_clone();
        let mut i = ix(self.program, ixs::EndVault {}, acc::EndVault {
            payer: pk(&c), vault: self.vault, secret: self.secret, magic_program: MagicProgram::id(), magic_context: MAGIC_CONTEXT_ID,
        });
        for p in &self.players {
            i.accounts.push(AccountMeta::new(p.seat, false));
        }
        self.send(Ephemeral, &[&c], i)
    }

    /// settle_vault with seats in roster order (they were registered in join order in these tests).
    fn settle(&mut self) -> Result<(), String> {
        let caller = self.creator.insecure_clone();
        let mut i = ix(self.program, ixs::SettleVault {}, acc::SettleVault {
            caller: pk(&caller), vault: self.vault, secret: self.secret, creator: pk(&self.creator),
        });
        for p in &self.players {
            i.accounts.push(AccountMeta::new(p.seat, false));
        }
        for p in &self.players {
            i.accounts.push(AccountMeta::new(pk(&p.wallet), false));
        }
        self.send(Base, &[&caller], i)
    }
}

// ----------------------------------------------------------------------------- tests

#[test]
fn the_secret_is_unreadable_to_everyone_and_the_vault_leaks_nothing() {
    let mut w = World::new();
    w.open();
    let p0 = w.join(DEPOSIT);

    // The program can use the code (the other tests score guesses against it), but an
    // unauthenticated reader sees nothing...
    let anonymous = w.svm.get_account_for(Ephemeral, &as_address(w.secret));
    assert!(anonymous.is_none(), "an unauthenticated read must not see the secret");

    // ...and no wallet, session key or the creator is a member of its permission.
    for reader in [w.creator.insecure_clone(), w.players[p0].session.insecure_clone(), w.players[p0].wallet.insecure_clone()] {
        w.svm.set_authorized_user(Some(reader.pubkey()));
        let seen = w.svm.get_account_for(Ephemeral, &as_address(w.secret));
        w.svm.set_authorized_user(None);
        assert!(seen.is_none(), "{} must not be able to read the secret", reader.pubkey());
    }

    // The public vault never contains the code while it is live.
    let v = w.vault_state(Ephemeral);
    assert_eq!(v.revealed, [0u8; MAX_CODE]);
    assert_eq!(v.winner, Pubkey::default());
    assert_eq!(v.pot(), SEED);
}

#[test]
fn feedback_is_private_to_the_guessing_seat() {
    let mut w = World::new();
    w.open();
    let a = w.join(DEPOSIT);
    let b = w.join(DEPOSIT);

    // Right symbol in the right place (black), one right symbol in the wrong place (white).
    w.guess_and_wait(a, g(&[0, 3, 5, 5]));

    let own = w.seat_as(Some(w.players[a].session.insecure_clone()), a).expect("a reads own seat");
    assert_eq!(own.guesses, 1);
    assert_eq!(own.spent, FEE);
    let row = own.history[0];
    assert_eq!((row.guess, row.black, row.white), (g(&[0, 3, 5, 5]), 1, 1));

    assert!(w.seat_as(Some(w.players[b].session.insecure_clone()), a).is_none(), "b cannot read a's feedback");
    assert!(w.seat_as(Some(w.creator.insecure_clone()), a).is_none(), "the creator cannot read it either");

    // The public vault only learns that a guess happened and how close the best one was.
    let v = w.vault_state(Ephemeral);
    assert_eq!((v.guesses, v.fees, v.best_black), (1, FEE, 1));
    assert_eq!(v.best_by, pk(&w.players[a].wallet));
    assert_eq!(v.status, VaultStatus::Active as u8);
}

#[test]
fn cracking_it_pays_the_cracker_the_whole_pot_less_the_creator_cut() {
    let mut w = World::new();
    w.open();
    let a = w.join(DEPOSIT);
    let b = w.join(DEPOSIT);

    for wrong in [g(&[5, 5, 5, 5]), g(&[4, 4, 4, 4]), g(&[0, 0, 0, 0])] {
        w.guess_and_wait(a, wrong);
    }
    w.guess(b, g(&CODE)).expect("b cracks it");

    let v = w.vault_state(Ephemeral);
    assert_eq!(v.status, VaultStatus::Cracked as u8);
    assert_eq!(v.winner, pk(&w.players[b].wallet));
    assert_eq!(v.fees, 4 * FEE);
    assert_eq!(&v.revealed[..4], &CODE);

    // No more guesses once it is cracked.
    assert!(err_code(&w.guess(a, g(&[1, 1, 1, 1])).unwrap_err(), HeistError::NotActive));

    w.end_vault().expect("end_vault");
    assert!(!is_delegated(&w.svm, &as_address(w.vault)), "vault is back on the base layer");
    assert_eq!(w.vault_state(Base).status, VaultStatus::Cracked as u8);

    let (creator_before, a_before, b_before) = (w.balance(pk(&w.creator)), w.balance(pk(&w.players[a].wallet)), w.balance(pk(&w.players[b].wallet)));
    w.settle().expect("settle");

    let fees = 4 * FEE;
    let cut = fees * CREATOR_BPS as u64 / 10_000;
    let prize = SEED + fees - cut;
    let (creator_gain, a_gain, b_gain) = (
        w.balance(pk(&w.creator)) - creator_before,
        w.balance(pk(&w.players[a].wallet)) - a_before,
        w.balance(pk(&w.players[b].wallet)) - b_before,
    );
    // b: the prize plus its unspent credit (and seat rent back).
    assert!(b_gain >= prize + (DEPOSIT - FEE) && b_gain <= prize + (DEPOSIT - FEE) + RENT_SLACK, "b_gain={b_gain}");
    // a: only its unspent credit (3 guesses spent), plus rent back.
    assert!(a_gain >= DEPOSIT - 3 * FEE && a_gain <= DEPOSIT - 3 * FEE + RENT_SLACK, "a_gain={a_gain}");
    // creator: the cut, plus the secret account's rent (minus the settle tx fee it paid).
    assert!(creator_gain + RENT_SLACK >= cut && creator_gain <= cut + RENT_SLACK, "creator_gain={creator_gain}");

    let v = w.vault_state(Base);
    assert!(v.settled);
    assert!(w.svm.get_account_for(Base, &as_address(w.secret)).map_or(true, |a| a.lamports == 0), "secret closed");
    assert!(w.settle().is_err(), "cannot settle twice");
}

#[test]
fn an_uncracked_vault_expires_and_pays_the_closest_player() {
    let mut w = World::new();
    w.open();
    let a = w.join(DEPOSIT);
    let b = w.join(DEPOSIT);

    w.guess_and_wait(a, g(&[0, 5, 5, 5])); // one black: a is closest
    w.guess_and_wait(b, g(&[5, 5, 5, 5])); // nothing
    w.guess_and_wait(b, g(&[4, 4, 4, 4]));

    w.expire().expect("a no-op before the deadline");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Active as u8, "not due yet");

    w.warp_seconds(DURATION as i64 + 1);
    assert!(err_code(&w.guess(a, g(&[1, 1, 1, 1])).unwrap_err(), HeistError::TimeUp));
    w.expire().expect("expire");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Expired as u8);

    w.end_vault().expect("end_vault");
    let v = w.vault_state(Base);
    assert_eq!(&v.revealed[..4], &CODE, "an expired vault reveals its code so anyone can audit it");

    let (creator_before, a_before) = (w.balance(pk(&w.creator)), w.balance(pk(&w.players[a].wallet)));
    w.settle().expect("settle");

    let fees = 3 * FEE;
    let consolation = fees * CONSOLATION_BPS as u64 / 10_000;
    let a_gain = w.balance(pk(&w.players[a].wallet)) - a_before;
    let creator_gain = w.balance(pk(&w.creator)) - creator_before;
    let a_expected = consolation + (DEPOSIT - FEE);
    assert!(a_gain >= a_expected && a_gain <= a_expected + RENT_SLACK, "a_gain={a_gain}");
    let creator_expected = SEED + fees - consolation;
    assert!(creator_gain + RENT_SLACK >= creator_expected && creator_gain <= creator_expected + RENT_SLACK, "creator_gain={creator_gain}");
}

#[test]
fn nobody_close_means_the_creator_keeps_everything() {
    let mut w = World::new();
    w.open();
    let a = w.join(DEPOSIT);
    w.guess_and_wait(a, g(&[5, 5, 5, 5]));
    w.warp_seconds(DURATION as i64 + 1);
    w.expire().unwrap();
    w.end_vault().unwrap();

    let creator_before = w.balance(pk(&w.creator));
    w.settle().unwrap();
    let creator_gain = w.balance(pk(&w.creator)) - creator_before;
    let expected = SEED + FEE;
    assert!(creator_gain + RENT_SLACK >= expected && creator_gain <= expected + RENT_SLACK, "creator_gain={creator_gain}");
}

#[test]
fn guesses_are_validated_rate_limited_and_priced() {
    let mut w = World::new();
    let mut p = params();
    p.fee_step = FEE / 2; // each guess costs 0.5 FEE more than the last
    w.open_with(p, &CODE);
    let a = w.join(DEPOSIT);

    assert!(err_code(&w.guess(a, g(&[6, 0, 0, 0])).unwrap_err(), HeistError::BadGuess), "symbol out of range");
    assert!(err_code(&w.guess(a, g(&[0, 0, 0, 0, 1])).unwrap_err(), HeistError::BadGuess), "dirty tail");

    w.guess(a, g(&[5, 5, 5, 5])).unwrap();
    assert!(err_code(&w.guess(a, g(&[4, 4, 4, 4])).unwrap_err(), HeistError::Cooldown), "no hammering");
    w.advance_slots(GUESS_COOLDOWN_SLOTS);
    w.guess(a, g(&[4, 4, 4, 4])).unwrap();

    let seat = w.seat_as(Some(w.players[a].session.insecure_clone()), a).unwrap();
    assert_eq!(seat.spent, FEE + (FEE + FEE / 2), "the second guess costs more than the first");
}

#[test]
fn credit_runs_out() {
    let mut w = World::new();
    w.open();
    let a = w.join(FEE * 2); // exactly two guesses
    w.guess_and_wait(a, g(&[5, 5, 5, 5]));
    w.guess_and_wait(a, g(&[4, 4, 4, 4]));
    assert!(err_code(&w.guess(a, g(&[3, 3, 3, 3])).unwrap_err(), HeistError::InsufficientCredit));
}

#[test]
fn only_the_seats_own_session_key_can_guess() {
    let mut w = World::new();
    w.open();
    let a = w.join(DEPOSIT);
    let b = w.join(DEPOSIT);
    // b's session key tries to spend a's seat.
    let s = w.players[b].session.insecure_clone();
    let i = ix(w.program, ixs::SubmitGuess { guess: g(&[5, 5, 5, 5]) }, acc::SubmitGuess {
        signer: pk(&s), vault: w.vault, secret: w.secret, seat: w.players[a].seat,
    });
    let e = w.send(Ephemeral, &[&s], i).unwrap_err();
    assert!(err_code(&e, HeistError::UnknownSigner), "{e}");
}

#[test]
fn the_secret_must_be_locked_before_randomness_is_requested() {
    let mut w = World::new();
    w.create_vault_with(params()).unwrap();
    w.delegate_vault();
    w.init_vault_permission().unwrap();
    // Skipping init_secret_permission: the VRF request has to refuse.
    let e = w.request_secret().unwrap_err();
    assert!(err_code(&e, HeistError::SecretNotLocked), "{e}");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Setup as u8);
    assert!(!w.vault_state(Ephemeral).vrf_requested);
}

#[test]
fn a_creator_can_abort_a_vault_that_never_opened_and_get_the_seed_back() {
    let mut w = World::new();
    w.create_vault_with(params()).unwrap();
    w.delegate_vault();

    let c = w.creator.insecure_clone();
    w.abort_as(&c).expect("abort");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Aborted as u8);

    w.end_vault().expect("end");
    let before = w.balance(pk(&w.creator));
    w.settle().expect("settle");
    let gain = w.balance(pk(&w.creator)) - before;
    assert!(gain + RENT_SLACK >= SEED && gain <= SEED + RENT_SLACK, "gain={gain}");
}

#[test]
fn trivial_or_malformed_vaults_are_rejected() {
    let mut w = World::new();
    let mut easy = params();
    easy.code_len = 3;
    easy.symbols = 4; // 24 codes when no drink repeats
    assert!(err_code(&w.create_vault_with(easy).unwrap_err(), HeistError::TooEasy));

    for bad in [
        VaultParams { code_len: 5, symbols: 4, ..params() }, // fewer drinks than places: no repeat-free code exists
        VaultParams { code_len: 2, ..params() },
        VaultParams { symbols: 17, ..params() },
        VaultParams { guess_fee: 0, ..params() },
        VaultParams { seed_lamports: 0, ..params() },
        VaultParams { creator_bps: 3_001, ..params() },
        VaultParams { consolation_bps: 5_001, ..params() },
        VaultParams { duration_secs: 10, ..params() },
    ] {
        assert!(err_code(&w.create_vault_with(bad).unwrap_err(), HeistError::BadParams));
    }
}

#[test]
fn a_deposit_below_one_guess_is_refused_and_the_roster_is_capped() {
    let mut w = World::new();
    w.open();
    let e = w.join_base(FEE - 1).unwrap_err();
    assert!(err_code(&e, HeistError::DepositTooSmall), "{e}");

    for _ in 0..MAX_SEATS {
        w.join(DEPOSIT);
    }
    let extra = w.join_base(DEPOSIT).expect("a ninth wallet can deposit on base");
    w.init_seat_permission(extra).unwrap();
    let e = w.register(extra).unwrap_err();
    assert!(err_code(&e, HeistError::VaultFull), "{e}");
    assert_eq!(w.seat_as(Some(w.players[extra].session.insecure_clone()), extra).unwrap().index, NOT_SEATED);
}

#[test]
fn a_seat_that_never_registered_can_leave_and_get_its_credit_back() {
    let mut w = World::new();
    w.open();
    let p = w.join_base(DEPOSIT).unwrap();
    w.init_seat_permission(p).unwrap();

    let s = w.players[p].session.insecure_clone();
    let seat = w.players[p].seat;
    let i = ix(w.program, ixs::ExitSeat {}, acc::ExitSeat {
        payer: pk(&s), seat, magic_program: MagicProgram::id(), magic_context: MAGIC_CONTEXT_ID,
    });
    w.send(Ephemeral, &[&s], i).expect("exit_seat");
    assert!(!is_delegated(&w.svm, &as_address(seat)), "seat is back on the base layer");

    let wallet = w.players[p].wallet.insecure_clone();
    let before = w.balance(pk(&wallet));
    let close = ix(w.program, ixs::CloseSeat {}, acc::CloseSeat { player: pk(&wallet), seat });
    w.send(Base, &[&wallet], close).expect("close_seat");
    let gain = w.balance(pk(&wallet)) - before;
    assert!(gain + RENT_SLACK >= DEPOSIT, "gain={gain}");
}

#[test]
fn a_registered_seat_cannot_leave_early() {
    let mut w = World::new();
    w.open();
    let p = w.join(DEPOSIT);
    let s = w.players[p].session.insecure_clone();
    let i = ix(w.program, ixs::ExitSeat {}, acc::ExitSeat {
        payer: pk(&s), seat: w.players[p].seat, magic_program: MagicProgram::id(), magic_context: MAGIC_CONTEXT_ID,
    });
    let e = w.send(Ephemeral, &[&s], i).unwrap_err();
    assert!(err_code(&e, HeistError::SeatInUse), "{e}");
}

#[test]
fn the_rollups_scheduler_can_expire_the_vault_with_nobody_online() {
    let mut w = World::new();
    w.open();
    let a = w.join(DEPOSIT);
    w.guess_and_wait(a, g(&[5, 5, 5, 5]));

    let c = w.creator.insecure_clone();
    let i = ix(w.program, ixs::ScheduleExpiry {}, acc::ScheduleExpiry { payer: pk(&c), vault: w.vault, magic_program: MAGIC_PROGRAM_ID });
    w.send(Ephemeral, &[&c], i).expect("schedule_expiry");
    assert!(w.vault_state(Ephemeral).expiry_scheduled);

    w.warp_seconds(DURATION as i64 + 1);
    w.advance_slots(60); // a few crank intervals
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Expired as u8, "the crank called expire_vault");
}

#[test]
fn a_session_key_is_topped_up_at_join() {
    let mut w = World::new();
    w.open();
    let p = w.join(DEPOSIT);
    assert!(w.balance(pk(&w.players[p].session)) >= SESSION_TOPUP);
}

// ----------------------------------------------------------------------------- lobby

/// Settles a called-off game and checks the host got the seed back and each player their own credit.
fn assert_refunded(w: &mut World, deposits: &[u64]) {
    w.end_vault().expect("end");
    let creator_before = w.balance(pk(&w.creator));
    let before: Vec<u64> = w.players.iter().map(|p| w.balance(pk(&p.wallet))).collect();
    w.settle().expect("settle");
    let gain = w.balance(pk(&w.creator)) - creator_before;
    assert!(gain + RENT_SLACK >= SEED && gain <= SEED + RENT_SLACK, "the host gets the seed back, gain={gain}");
    for (i, dep) in deposits.iter().enumerate() {
        let back = w.balance(pk(&w.players[i].wallet)) - before[i];
        assert!(back >= *dep && back <= *dep + RENT_SLACK, "player {i} gets the whole credit back, back={back}");
    }
}

#[test]
fn the_clock_does_not_run_until_the_host_presses_start() {
    let mut w = World::new();
    w.open_lobby();
    assert_eq!(w.vault_state(Ephemeral).expires_at, T0 + LOBBY_TIMEOUT_SECS, "the lobby has its own deadline");

    // Friends gather: joining works, guessing does not, and waiting costs nothing.
    let a = w.join(DEPOSIT);
    let b = w.join(DEPOSIT);
    assert_eq!(w.vault_state(Ephemeral).seat_count, 2);
    let e = w.guess(a, g(&[0, 1, 2, 3])).unwrap_err();
    assert!(err_code(&e, HeistError::NotActive), "no guessing in the lobby: {e}");
    w.warp_seconds(i64::from(DURATION) * 2); // far longer than a whole game
    w.expire().expect("a no-op");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Lobby as u8, "the lobby outlasts the game clock");

    // Only the host (the creator's wallet) can start it.
    let player_wallet = w.players[b].wallet.insecure_clone();
    assert!(err_code(&w.start_as(&player_wallet).unwrap_err(), HeistError::NotHost));
    let session = w.players[b].session.insecure_clone();
    assert!(err_code(&w.start_as(&session).unwrap_err(), HeistError::NotHost));

    let host = w.creator.insecure_clone();
    w.start_as(&host).expect("host starts");
    let v = w.vault_state(Ephemeral);
    assert_eq!(v.status, VaultStatus::Active as u8);
    assert_eq!(v.expires_at, T0 + i64::from(DURATION) * 3, "the full game clock starts at Start, not at the VRF");
    assert!(err_code(&w.start_as(&host).unwrap_err(), HeistError::NotLobby), "no double start");

    // Now it plays like any game, with the whole clock still ahead.
    w.guess_and_wait(a, g(&[3, 2, 1, 0]));
    w.warp_seconds(i64::from(DURATION) - 1);
    w.guess_and_wait(b, g(&CODE));
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Cracked as u8);
}

#[test]
fn the_host_can_call_off_a_lobby_and_everyone_is_refunded() {
    let mut w = World::new();
    w.open_lobby();
    let a = w.join(DEPOSIT);
    w.join(DEPOSIT * 2);

    let stranger = w.players[a].wallet.insecure_clone();
    assert!(err_code(&w.abort_as(&stranger).unwrap_err(), HeistError::NotHost), "a player cannot cancel someone else's game");
    let host = w.creator.insecure_clone();
    w.abort_as(&host).expect("host cancels");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Aborted as u8);
    assert!(err_code(&w.start_as(&host).unwrap_err(), HeistError::NotLobby), "a cancelled game cannot start");
    assert!(err_code(&w.guess(a, g(&CODE)).unwrap_err(), HeistError::NotActive));
    assert_refunded(&mut w, &[DEPOSIT, DEPOSIT * 2]);
}

#[test]
fn a_game_cannot_be_called_off_once_it_has_started() {
    let mut w = World::new();
    w.open();
    let host = w.creator.insecure_clone();
    assert!(err_code(&w.abort_as(&host).unwrap_err(), HeistError::NotSetup), "players have paid in: no cancelling a live game");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Active as u8);
}

#[test]
fn a_host_who_never_starts_cannot_trap_the_players_money() {
    let mut w = World::new();
    w.open_lobby();
    w.join(DEPOSIT);
    w.join(DEPOSIT);

    w.warp_seconds(LOBBY_TIMEOUT_SECS - 1);
    w.expire().expect("a no-op, the lobby is still open");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Lobby as u8);

    w.warp_seconds(1);
    let host = w.creator.insecure_clone();
    assert!(err_code(&w.start_as(&host).unwrap_err(), HeistError::LobbyOver), "too late to start");
    w.expire().expect("anyone can call a timed-out lobby off");
    assert_eq!(w.vault_state(Ephemeral).status, VaultStatus::Aborted as u8);
    assert_refunded(&mut w, &[DEPOSIT, DEPOSIT]);
}
