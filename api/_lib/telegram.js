// api/_lib/telegram.js
// Timing-safe verification of Telegram WebApp initData

import crypto from "crypto";

export function verifyInitData(initData, botToken, options = {}) {
  if (!initData || typeof initData !== "string" || !botToken) {
    return null;
  }

  const maxAgeSeconds =
    options.maxAgeSeconds !== undefined
      ? Number(options.maxAgeSeconds)
      : Number(process.env.INIT_DATA_MAX_AGE_SECONDS || 86400);

  let params;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return null;
  }

  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
    return null;
  }

  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secretKey = crypto
    .createHmac("sha256", "WebAppData")
    .update(botToken)
    .digest();

  const computedHex = crypto
    .createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const hashBuf = Buffer.from(hash.toLowerCase(), "hex");
  const computedBuf = Buffer.from(computedHex.toLowerCase(), "hex");
  if (
    hashBuf.length !== computedBuf.length ||
    !crypto.timingSafeEqual(hashBuf, computedBuf)
  ) {
    return null;
  }

  if (maxAgeSeconds > 0) {
    const authDate = Number(params.get("auth_date") || 0);
    const now = Math.floor(Date.now() / 1000);
    if (!authDate || now - authDate > maxAgeSeconds) {
      return null;
    }
  }

  const rawUser = params.get("user");
  if (!rawUser) return null;

  try {
    const user = JSON.parse(rawUser);
    if (!user || !user.id) return null;
    return user;
  } catch {
    return null;
  }
}

export function sanitizeId(id) {
  if (!id || typeof id !== "string") return null;
  const trimmed = id.trim();
  // Restrict to safe URL-base64 chars to prevent Firebase path traversal
  return /^[A-Za-z0-9_-]{8,64}$/.test(trimmed) ? trimmed : null;
}
