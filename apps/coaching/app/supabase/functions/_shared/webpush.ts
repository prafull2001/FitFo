// Minimal Web Push (RFC 8030) sender for Deno.
// VAPID auth + aes128gcm payload encryption.
//
// Uses Deno's native crypto.subtle so no external deps. Designed for the
// per-message volumes we'll see (low hundreds per day), not bulk fanout.
//
// Usage:
//   await sendWebPush({
//     subscription: { endpoint, keys: { p256dh, auth } },
//     payload: JSON.stringify({ title, body, url }),
//     vapid: { publicKey, privateKey, subject },
//     ttl: 86400,
//   });
//
// Throws on non-2xx response. Caller should catch and mark the subscription
// as failed when 404/410 (gone).

interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface VapidConfig {
  publicKey: string;   // base64url ECDSA P-256 public key
  privateKey: string;  // base64url ECDSA P-256 private key
  subject: string;     // mailto:... or https://...
}

interface SendOptions {
  subscription: PushSubscription;
  payload: string;
  vapid: VapidConfig;
  ttl?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  topic?: string;
}

export async function sendWebPush(opts: SendOptions): Promise<{ ok: boolean; status: number; statusText: string; body?: string }> {
  const { subscription, payload, vapid, ttl = 86400, urgency = "normal", topic } = opts;

  // ---- 1. VAPID JWT ----
  const url = new URL(subscription.endpoint);
  const audience = `${url.protocol}//${url.host}`;
  const jwt = await buildVapidJwt(audience, vapid);

  // ---- 2. Payload encryption (aes128gcm) ----
  const encrypted = await encryptPayload(payload, subscription.keys);

  // ---- 3. Request ----
  const headers: Record<string, string> = {
    "Authorization": `vapid t=${jwt}, k=${vapid.publicKey}`,
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    "Content-Length": String(encrypted.byteLength),
    "TTL": String(ttl),
    "Urgency": urgency,
  };
  if (topic) headers["Topic"] = topic;

  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers,
    body: encrypted,
  });

  const text = res.ok ? "" : await res.text().catch(() => "");
  return { ok: res.ok, status: res.status, statusText: res.statusText, body: text };
}

// ----------------------------------------------------------------------------
// VAPID JWT (ES256)
// ----------------------------------------------------------------------------
async function buildVapidJwt(audience: string, vapid: VapidConfig): Promise<string> {
  const header = { typ: "JWT", alg: "ES256" };
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600; // 12h
  const claims = { aud: audience, exp, sub: vapid.subject };

  const segments = [
    b64url(JSON.stringify(header)),
    b64url(JSON.stringify(claims)),
  ];
  const signingInput = segments.join(".");

  // Import the private key. Pass the public key from THIS vapid config so the
  // JWK can be built without relying on a globalThis side-channel that every
  // caller must remember to set (messages + voice-note-send did not, so all DM
  // and voice-note push silently threw and was swallowed). P0 fix.
  const privateKey = await importEcPrivateKey(vapid.privateKey, vapid.publicKey);
  const sigBytes = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(signingInput),
  );

  const sigB64 = b64urlBytes(new Uint8Array(sigBytes));
  return `${signingInput}.${sigB64}`;
}

async function importEcPrivateKey(rawPrivateKey: string, publicKey?: string): Promise<CryptoKey> {
  // The "private key" from web-push generate-vapid-keys is the raw 32-byte d value.
  // SubtleCrypto wants either JWK or PKCS8. We'll construct JWK with both d (priv)
  // and the matching x+y from the corresponding public key derivation.
  const d = b64urlDecode(rawPrivateKey);
  if (d.length !== 32) throw new Error("vapid_private_key_must_be_32_bytes");
  // Prefer the public key passed in via the VAPID config (every caller has it);
  // fall back to the globalThis side-channel for legacy callers.
  const publicRaw = publicKey || (globalThis as any).__vapidPublic;
  if (!publicRaw) throw new Error("vapid_public_key_not_set");
  const pub = b64urlDecode(publicRaw);
  if (pub.length !== 65 || pub[0] !== 0x04) throw new Error("vapid_public_key_must_be_uncompressed_65_bytes");
  const x = pub.subarray(1, 33);
  const y = pub.subarray(33, 65);

  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: b64urlBytes(d),
    x: b64urlBytes(x),
    y: b64urlBytes(y),
    ext: true,
  };
  return await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

// ----------------------------------------------------------------------------
// Payload encryption (aes128gcm, RFC 8291)
// ----------------------------------------------------------------------------
async function encryptPayload(plaintext: string, subKeys: { p256dh: string; auth: string }): Promise<Uint8Array> {
  // Receiver public key (subscription.keys.p256dh), uncompressed P-256, 65 bytes
  const ua_public = b64urlDecode(subKeys.p256dh);
  const auth_secret = b64urlDecode(subKeys.auth);

  // 1. Generate ephemeral ECDH keypair (sender side)
  const senderKp = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]
  );
  const senderPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", senderKp.publicKey)); // 65 bytes
  // 2. Import receiver public key for ECDH derive
  const receiverPub = await crypto.subtle.importKey(
    "raw", ua_public, { name: "ECDH", namedCurve: "P-256" }, false, []
  );
  // 3. Derive shared secret (32 bytes)
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: receiverPub }, senderKp.privateKey, 256
  ));

  // 4. HKDF: derive content encryption key (IKM = sharedSecret, salt = auth_secret + 16 random)
  // RFC 8291 derivation:
  //   PRK_key = HMAC-SHA-256(auth_secret, sharedSecret)
  //   key_info = "WebPush: info\x00" || ua_public || sender_public
  //   IKM = HMAC-SHA-256(PRK_key, key_info || \x01)
  //   salt = 16 random bytes
  //   PRK = HMAC-SHA-256(salt, IKM)
  //   cek_info = "Content-Encoding: aes128gcm\x00"
  //   CEK = HMAC-SHA-256(PRK, cek_info || \x01)[0..15]
  //   nonce_info = "Content-Encoding: nonce\x00"
  //   nonce = HMAC-SHA-256(PRK, nonce_info || \x01)[0..11]
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const prkKey = await hmac(auth_secret, sharedSecret);
  const keyInfo = concat(
    new TextEncoder().encode("WebPush: info\0"),
    ua_public,
    senderPubRaw,
  );
  const ikm = await hmac(prkKey, concat(keyInfo, new Uint8Array([0x01])));

  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(new TextEncoder().encode("Content-Encoding: aes128gcm\0"), new Uint8Array([0x01])))).subarray(0, 16);
  const nonce = (await hmac(prk, concat(new TextEncoder().encode("Content-Encoding: nonce\0"), new Uint8Array([0x01])))).subarray(0, 12);

  // 5. Build the encrypted payload: pad with 0x02 + 0x00 padding
  // RFC 8188: plaintext || 0x02 (last-record delim)
  const plain = new TextEncoder().encode(plaintext);
  const padded = concat(plain, new Uint8Array([0x02]));

  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce }, aesKey, padded,
  ));

  // 6. Assemble the aes128gcm content-encoding header:
  //    salt(16) || rs(4=4096) || idlen(1) || keyid(senderPub, 65) || ciphertext
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const header = concat(salt, recordSize, new Uint8Array([senderPubRaw.length]), senderPubRaw);
  return concat(header, ciphertext);
}

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

function b64url(s: string): string {
  return b64urlBytes(new TextEncoder().encode(s));
}
function b64urlBytes(bytes: Uint8Array): string {
  let s = btoa(String.fromCharCode(...bytes));
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...arrs: Uint8Array[]): Uint8Array {
  const len = arrs.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrs) { out.set(a, off); off += a.length; }
  return out;
}

// Set the VAPID public key once at boot
export function setVapidPublicKey(publicKey: string) {
  (globalThis as any).__vapidPublic = publicKey;
}
