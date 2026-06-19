// PBKDF2-SHA256 password hashing using Deno's built-in crypto.subtle.
//
// Hash format: pbkdf2:<iter>:<salt_hex>:<derived_hex>
//   iter       , PBKDF2 iteration count (currently 210_000, OWASP 2023 floor)
//   salt_hex   , 16-byte random salt as hex
//   derived_hex, 32-byte derived key as hex
//
// Why PBKDF2 and not bcrypt/scrypt/argon2:
// - crypto.subtle.deriveBits with PBKDF2 is Deno-native. No esm.sh import,
//   no cold-start latency penalty, no supply-chain surface.
// - 210k iterations on SHA-256 is the current OWASP recommendation for
//   PBKDF2-HMAC-SHA256 (https://cheatsheetseries.owasp.org/cheatsheets/
//   Password_Storage_Cheat_Sheet.html). Bcrypt cost 12 is roughly equivalent.
// - Verification is constant-time via a manual XOR-fold rather than string
//   compare.
//
// Bump ITER at the call site when the floor moves; verifyPassword tolerates
// any iter encoded in the stored hash, so existing rows don't break on bump.

const PBKDF2_ITER = 210_000;
const PBKDF2_BITS = 256;
const SALT_BYTES = 16;
const ALGO = "PBKDF2";
const HASH = "SHA-256";

const encoder = new TextEncoder();

export async function hashPassword(plain: string): Promise<string> {
  if (typeof plain !== "string" || plain.length < 8) {
    throw new Error("password_too_short");
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const derived = await pbkdf2(plain, salt, PBKDF2_ITER);
  return `pbkdf2:${PBKDF2_ITER}:${toHex(salt)}:${toHex(derived)}`;
}

export async function verifyPassword(plain: string, stored: string | null): Promise<boolean> {
  if (!stored || typeof stored !== "string") return false;
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iter = parseInt(parts[1], 10);
  if (!Number.isInteger(iter) || iter < 10_000 || iter > 5_000_000) return false;
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt || !expected) return false;
  const derived = await pbkdf2(plain, salt, iter);
  return timingSafeEqualBytes(derived, expected);
}

async function pbkdf2(plain: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(plain),
    { name: ALGO },
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: ALGO, salt, iterations: iter, hash: HASH },
    key,
    PBKDF2_BITS,
  );
  return new Uint8Array(bits);
}

function toHex(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function fromHex(s: string): Uint8Array | null {
  if (typeof s !== "string" || s.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(s)) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
