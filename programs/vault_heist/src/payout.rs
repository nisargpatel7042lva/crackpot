//! Pure payout maths, unit-tested natively. Every lamport of `seed + fees` is accounted for.

use crate::state::{VaultStatus, BPS};

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct Payout {
    /// The cracker (only when the vault was cracked).
    pub winner: u64,
    /// The vault's creator: their cut, or the whole pot back when nobody cracked it.
    pub creator: u64,
    /// The player who got closest, when the vault expired uncracked.
    pub consolation: u64,
}

impl Payout {
    pub fn total(&self) -> Option<u64> {
        self.winner.checked_add(self.creator)?.checked_add(self.consolation)
    }
}

fn bps_of(amount: u64, bps: u16) -> Option<u64> {
    u64::try_from((amount as u128).checked_mul(bps as u128)? / BPS as u128).ok()
}

/// How the pot (`seed` from the creator + `fees` from guessers) is split once a vault is final.
///
/// * Cracked: the creator keeps `creator_bps` of the fees; the cracker gets everything else.
/// * Expired: the closest guesser (if any scored a black peg) gets `consolation_bps` of the fees;
///   the creator gets the rest, seed included.
/// * Aborted: the vault never opened, so nobody guessed; the creator gets the seed back.
///
/// Returns `None` for a non-final status or on overflow.
pub fn payouts(
    status: VaultStatus,
    seed: u64,
    fees: u64,
    creator_bps: u16,
    consolation_bps: u16,
    has_closest: bool,
) -> Option<Payout> {
    let pot = seed.checked_add(fees)?;
    let p = match status {
        VaultStatus::Cracked => {
            let creator = bps_of(fees, creator_bps)?;
            Payout { winner: pot.checked_sub(creator)?, creator, consolation: 0 }
        }
        VaultStatus::Expired => {
            let consolation = if has_closest { bps_of(fees, consolation_bps)? } else { 0 };
            Payout { winner: 0, creator: pot.checked_sub(consolation)?, consolation }
        }
        VaultStatus::Aborted => Payout { winner: 0, creator: pot, consolation: 0 },
        VaultStatus::Setup | VaultStatus::Lobby | VaultStatus::Active => return None,
    };
    debug_assert_eq!(p.total(), Some(pot));
    Some(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOL: u64 = 1_000_000_000;

    #[test]
    fn cracked_pays_the_cracker_the_pot_minus_the_creator_cut() {
        // 1 SOL seed + 0.4 SOL of fees, creator takes 10% of fees.
        let p = payouts(VaultStatus::Cracked, SOL, 400_000_000, 1_000, 3_000, true).unwrap();
        assert_eq!(p, Payout { winner: SOL + 360_000_000, creator: 40_000_000, consolation: 0 });
        assert_eq!(p.total(), Some(SOL + 400_000_000));
    }

    #[test]
    fn expired_gives_the_closest_player_a_consolation() {
        let p = payouts(VaultStatus::Expired, SOL, 400_000_000, 1_000, 3_000, true).unwrap();
        assert_eq!(p.consolation, 120_000_000);
        assert_eq!(p.creator, SOL + 280_000_000);
        assert_eq!(p.winner, 0);
    }

    #[test]
    fn expired_with_nobody_close_returns_everything_to_the_creator() {
        let p = payouts(VaultStatus::Expired, SOL, 400_000_000, 1_000, 3_000, false).unwrap();
        assert_eq!(p, Payout { winner: 0, creator: SOL + 400_000_000, consolation: 0 });
    }

    #[test]
    fn aborted_refunds_the_seed() {
        let p = payouts(VaultStatus::Aborted, SOL, 0, 1_000, 3_000, false).unwrap();
        assert_eq!(p, Payout { winner: 0, creator: SOL, consolation: 0 });
    }

    #[test]
    fn open_vaults_pay_nothing() {
        assert_eq!(payouts(VaultStatus::Setup, SOL, 0, 0, 0, false), None);
        assert_eq!(payouts(VaultStatus::Active, SOL, 5, 0, 0, false), None);
        assert_eq!(payouts(VaultStatus::Lobby, SOL, 0, 0, 0, false), None);
    }

    #[test]
    fn the_split_always_adds_up_even_with_dust() {
        for fees in [0u64, 1, 3, 7, 999, 123_456_789, u32::MAX as u64] {
            for (status, closest) in [
                (VaultStatus::Cracked, true),
                (VaultStatus::Expired, true),
                (VaultStatus::Expired, false),
                (VaultStatus::Aborted, false),
            ] {
                let seed = 77_777_777;
                let p = payouts(status, seed, fees, 3_000, 5_000, closest).unwrap();
                assert_eq!(p.total(), Some(seed + fees), "{status:?} fees={fees}");
            }
        }
    }

    #[test]
    fn overflow_is_reported_not_wrapped() {
        assert_eq!(payouts(VaultStatus::Cracked, u64::MAX, 1, 0, 0, false), None);
    }
}
