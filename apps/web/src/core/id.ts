/**
 * Crockford Base32 ids (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, no I/L/O/U).
 *
 * Session, browser tab, and player ids use a short fixed length; invite links
 * still accept legacy ULID-like, NanoID, and UUID session ids.
 */
export const CROCKFORD_BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CROCKFORD_BASE32_ID_LENGTH = 5
export const CROCKFORD_BASE32_ID = new RegExp(
  `^[${CROCKFORD_BASE32_ALPHABET}]{${CROCKFORD_BASE32_ID_LENGTH}}$`,
)

/** Legacy 26-char letter-first Crockford (no timestamp prefix). */
export const ULID_LIKE_LENGTH = 26
const CROCKFORD_LETTER = 'ABCDEFGHJKMNPQRSTVWXYZ'
export const ULID_LIKE =
  /^[ABCDEFGHJKMNPQRSTVWXYZ][0-9ABCDEFGHJKMNPQRSTVWXYZ]{25}$/

function randomChar(alphabet: string): string {
  const bytes = new Uint8Array(1)
  crypto.getRandomValues(bytes)
  return alphabet[bytes[0]! % alphabet.length]!
}

export function createCrockfordBase32Id(
  length: number = CROCKFORD_BASE32_ID_LENGTH,
): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += randomChar(CROCKFORD_BASE32_ALPHABET)
  }
  return out
}

/** @deprecated Use {@link createCrockfordBase32Id} for new session/tab/player ids. */
export function createUlidLikeId(): string {
  let out = randomChar(CROCKFORD_LETTER)
  for (let i = 1; i < ULID_LIKE_LENGTH; i++) {
    out += randomChar(CROCKFORD_BASE32_ALPHABET)
  }
  return out
}
