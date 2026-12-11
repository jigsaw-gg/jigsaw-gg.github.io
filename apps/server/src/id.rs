//! Short Crockford Base32 ids (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`).

pub const CROCKFORD_BASE32_ID_LEN: usize = 5;

const ALPHABET: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

pub fn new_crockford_base32_id() -> String {
    use rand::RngCore;
    let mut rng = rand::rng();
    let mut out = String::with_capacity(CROCKFORD_BASE32_ID_LEN);
    for _ in 0..CROCKFORD_BASE32_ID_LEN {
        let b = (rng.next_u32() & 0xff) as u8;
        out.push(ALPHABET[(b as usize) % ALPHABET.len()] as char);
    }
    out
}
