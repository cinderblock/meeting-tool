/**
 * Secrets: generation and hashing. Only hashes are ever stored, so a copied
 * data directory doesn't hand anyone a working officer session.
 */

const BASE32 = "ABCDEFGHJKMNPQRSTVWXYZ0123456789"; // Crockford-ish: no I, L, O, U.

/** A 256-bit bearer token, base64url. */
export function newToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
    "base64url",
  );
}

/** A short random id for records: 80 bits, base32. */
export function newId(): string {
  return randomBase32(16).toLowerCase();
}

/**
 * A recovery code meant to be written down or kept in the chapter's password
 * manager: 20 base32 characters (100 bits) in groups of five.
 */
export function newRecoveryCode(): string {
  return randomBase32(20).match(/.{5}/g)!.join("-");
}

/** Normalises what a person typed: case, spaces and dashes don't matter. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashSecret(secret: string): string {
  return new Bun.CryptoHasher("sha256").update(secret).digest("hex");
}

function randomBase32(length: number): string {
  // 256 is a multiple of 32, so taking each byte mod 32 is unbiased.
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => BASE32[b % 32]).join("");
}
