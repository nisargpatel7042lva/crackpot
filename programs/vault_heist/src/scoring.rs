//! Pure Mastermind logic: no accounts, no clock, so it is unit-tested natively (`cargo test`).

use crate::state::{MAX_CODE, MAX_SYMBOLS};

/// Black pegs: right symbol in the right place.
/// White pegs: right symbol in the wrong place (each secret symbol is matched at most once).
///
/// Only the first `len` positions count. Callers must check `guess_is_valid` first: symbols
/// at or above `MAX_SYMBOLS` would index out of range.
pub fn score(secret: &[u8; MAX_CODE], guess: &[u8; MAX_CODE], len: usize) -> (u8, u8) {
    let mut black = 0u8;
    let mut secret_left = [0u8; MAX_SYMBOLS as usize];
    let mut guess_left = [0u8; MAX_SYMBOLS as usize];
    for i in 0..len.min(MAX_CODE) {
        if secret[i] == guess[i] {
            black += 1;
        } else {
            secret_left[secret[i] as usize] += 1;
            guess_left[guess[i] as usize] += 1;
        }
    }
    let mut white = 0u8;
    for s in 0..MAX_SYMBOLS as usize {
        white += secret_left[s].min(guess_left[s]);
    }
    (black, white)
}

/// A guess is valid when its first `len` symbols are below `symbols` and the unused tail is zero.
pub fn guess_is_valid(guess: &[u8; MAX_CODE], len: usize, symbols: u8) -> bool {
    len <= MAX_CODE
        && symbols <= MAX_SYMBOLS
        && guess[..len].iter().all(|&g| g < symbols)
        && guess[len..].iter().all(|&g| g == 0)
}

/// Turns 32 bytes of VRF output into a code. Two bytes per position, so the modulo bias for any
/// `symbols <= 16` is below 0.03%.
pub fn code_from_randomness(random: &[u8; 32], len: usize, symbols: u8) -> [u8; MAX_CODE] {
    let mut code = [0u8; MAX_CODE];
    let symbols = symbols.max(1) as u16;
    for i in 0..len.min(MAX_CODE) {
        let v = u16::from_le_bytes([random[2 * i], random[2 * i + 1]]);
        code[i] = (v % symbols) as u8;
    }
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(v: &[u8]) -> [u8; MAX_CODE] {
        let mut c = [0u8; MAX_CODE];
        c[..v.len()].copy_from_slice(v);
        c
    }

    #[test]
    fn exact_match_is_all_black() {
        assert_eq!(score(&code(&[1, 2, 3, 4]), &code(&[1, 2, 3, 4]), 4), (4, 0));
    }

    #[test]
    fn same_symbols_wrong_places_is_all_white() {
        assert_eq!(score(&code(&[1, 2, 3, 4]), &code(&[4, 3, 2, 1]), 4), (0, 4));
    }

    #[test]
    fn no_overlap_scores_nothing() {
        assert_eq!(score(&code(&[0, 0, 0, 0]), &code(&[1, 2, 3, 4]), 4), (0, 0));
    }

    #[test]
    fn duplicates_in_the_guess_are_matched_once() {
        // Secret has one 1; guess has three. One black, the other two 1s earn nothing.
        assert_eq!(score(&code(&[1, 2, 3, 4]), &code(&[1, 1, 1, 5]), 4), (1, 0));
        // Secret has two 1s, guess has three: two can pair up.
        assert_eq!(score(&code(&[1, 1, 2, 3]), &code(&[2, 1, 1, 1]), 4), (1, 2));
    }

    #[test]
    fn mixed_black_and_white() {
        assert_eq!(score(&code(&[1, 2, 3, 4]), &code(&[1, 3, 2, 5]), 4), (1, 2));
    }

    #[test]
    fn only_the_first_len_positions_count() {
        assert_eq!(score(&code(&[1, 2, 3, 9]), &code(&[1, 2, 3, 0]), 3), (3, 0));
    }

    #[test]
    fn guess_validation() {
        assert!(guess_is_valid(&code(&[0, 5, 5, 3]), 4, 6));
        assert!(!guess_is_valid(&code(&[0, 6, 5, 3]), 4, 6), "symbol out of range");
        assert!(!guess_is_valid(&code(&[0, 1, 2, 3, 1]), 4, 6), "dirty tail");
        assert!(!guess_is_valid(&code(&[0; 8]), 9, 6), "len too long");
    }

    #[test]
    fn code_from_randomness_stays_in_range() {
        for seed in 0u8..=255 {
            let mut r = [0u8; 32];
            for (i, b) in r.iter_mut().enumerate() {
                *b = seed.wrapping_mul(31).wrapping_add(i as u8 * 7);
            }
            for symbols in 4..=MAX_SYMBOLS {
                let c = code_from_randomness(&r, 8, symbols);
                assert!(c.iter().all(|&s| s < symbols));
                let short = code_from_randomness(&r, 5, symbols);
                assert!(short[5..].iter().all(|&s| s == 0), "unused tail stays zero");
            }
        }
    }

    #[test]
    fn code_from_randomness_is_deterministic_and_uses_every_position() {
        let r: [u8; 32] = core::array::from_fn(|i| (i * 13 + 5) as u8);
        assert_eq!(code_from_randomness(&r, 6, 10), code_from_randomness(&r, 6, 10));
        let mut r2 = r;
        r2[10] ^= 0x55; // position 5 uses bytes 10 and 11
        assert_ne!(code_from_randomness(&r, 6, 16)[5], code_from_randomness(&r2, 6, 16)[5]);
    }
}
