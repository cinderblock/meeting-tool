/**
 * Device tokens, as on the server: random bearer tokens of which only the
 * SHA-256 hash is stored. On Cloudflare a signed-in account is what earns one;
 * the token itself is what the web app sends in its first socket message.
 */

const BASE32 = "abcdefghjkmnpqrstvwxyz0123456789"; // No i, l, o, u.

/** A 256-bit bearer token, base64url. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** A short random id for records: 80 bits, base32. */
export function newId(): string {
  // 256 is a multiple of 32, so taking each byte mod 32 is unbiased.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => BASE32[b % 32]).join("");
}

export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
