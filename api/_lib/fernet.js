// api/_lib/fernet.js
// Zero-dependency Fernet implementation 100% compatible with Python cryptography.fernet
// Spec: Version (0x80) || Timestamp (8B BE) || IV (16B) || Ciphertext (AES-128-CBC) || HMAC-SHA256 (32B)

import crypto from "crypto";

const VERSION = 0x80;

function decodeFernetKey(secret) {
  if (!secret || typeof secret !== "string") {
    throw new Error("MINIAPP_SECRET is missing");
  }
  let cleaned = secret.trim();
  if (
    (cleaned.startsWith("b'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('b"') && cleaned.endsWith('"'))
  ) {
    cleaned = cleaned.slice(2, -1).trim();
  }
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  const key = Buffer.from(cleaned, "base64url");
  if (key.length !== 32) {
    // Fallback in case standard base64 chars (+ / =) were provided
    const fallback = Buffer.from(cleaned, "base64");
    if (fallback.length !== 32) {
      throw new Error(
        `Invalid MINIAPP_SECRET length: expected 32 decoded bytes, got ${fallback.length}`
      );
    }
    return {
      signingKey: fallback.subarray(0, 16),
      encryptionKey: fallback.subarray(16, 32),
    };
  }
  return {
    signingKey: key.subarray(0, 16),
    encryptionKey: key.subarray(16, 32),
  };
}

export function fernetEncrypt(plaintext, secret, timestampSeconds = null) {
  const { signingKey, encryptionKey } = decodeFernetKey(secret);
  const ts =
    timestampSeconds === null
      ? BigInt(Math.floor(Date.now() / 1000))
      : BigInt(Math.floor(timestampSeconds));

  const versionBuf = Buffer.from([VERSION]);
  const timeBuf = Buffer.alloc(8);
  timeBuf.writeBigUInt64BE(ts);

  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-128-cbc", encryptionKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(plaintext, "utf8")),
    cipher.final(),
  ]);

  const headerAndCipher = Buffer.concat([versionBuf, timeBuf, iv, encrypted]);
  const hmac = crypto
    .createHmac("sha256", signingKey)
    .update(headerAndCipher)
    .digest();

  return Buffer.concat([headerAndCipher, hmac])
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function fernetDecrypt(token, secret, maxTtlSeconds = 0) {
  if (!token || typeof token !== "string") {
    throw new Error("Invalid token");
  }
  const { signingKey, encryptionKey } = decodeFernetKey(secret);
  const raw = Buffer.from(token.trim(), "base64url");

  // Minimum length: 1 (ver) + 8 (ts) + 16 (iv) + 16 (1 AES block) + 32 (hmac) = 73 bytes
  if (raw.length < 73) {
    throw new Error("Token too short");
  }
  if (raw[0] !== VERSION) {
    throw new Error("Unsupported Fernet version");
  }

  const body = raw.subarray(0, raw.length - 32);
  const givenHmac = raw.subarray(raw.length - 32);
  const expectedHmac = crypto
    .createHmac("sha256", signingKey)
    .update(body)
    .digest();

  if (
    givenHmac.length !== expectedHmac.length ||
    !crypto.timingSafeEqual(givenHmac, expectedHmac)
  ) {
    throw new Error("Invalid HMAC signature");
  }

  const ts = Number(raw.readBigUInt64BE(1));
  if (maxTtlSeconds > 0) {
    const now = Math.floor(Date.now() / 1000);
    if (now - ts > maxTtlSeconds) {
      throw new Error("Token expired");
    }
  }

  const iv = raw.subarray(9, 25);
  const ciphertext = raw.subarray(25, raw.length - 32);
  const decipher = crypto.createDecipheriv("aes-128-cbc", encryptionKey, iv);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return plaintext.toString("utf8");
}

export function generateFernetKey() {
  return crypto
    .randomBytes(32)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}
