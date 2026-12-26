// api/_lib/telegram.js
// Timing-safe verification of Telegram WebApp initData + clear non-secret failure reasons

import crypto from "crypto";
import { fernetEncrypt, fernetDecrypt } from "./fernet.js";

export function cleanEnv(value) {
  if (typeof value !== "string") return "";
  let v = value.trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

export function parseRequestBody(req) {
  if (!req || req.body === undefined || req.body === null) return {};
  if (typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return {};
}

export function verifyInitDataDetailed(initData, rawBotToken, options = {}) {
  const botToken = cleanEnv(rawBotToken);
  if (!botToken) {
    return {
      user: null,
      reason: "missing_bot_token",
      hint: "BOT_TOKEN is missing in Vercel Environment Variables. Add it and redeploy.",
    };
  }

  if (!initData || typeof initData !== "string" || !initData.trim()) {
    return {
      user: null,
      reason: "missing_init_data",
      hint: "Open this Mini App from your Telegram bot's Menu Button or Web App button.",
    };
  }

  // Default 0 = do not reject older cached Mini App tabs unless explicitly configured
  const envMaxAge = Number(process.env.INIT_DATA_MAX_AGE_SECONDS || 0);
  const maxAgeSeconds =
    options.maxAgeSeconds !== undefined
      ? Number(options.maxAgeSeconds)
      : Number.isFinite(envMaxAge)
      ? envMaxAge
      : 0;

  let params;
  try {
    params = new URLSearchParams(initData.trim());
  } catch {
    return {
      user: null,
      reason: "malformed_init_data",
      hint: "Could not read Telegram session data. Reopen the Mini App from your bot.",
    };
  }

  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
    return {
      user: null,
      reason: "missing_hash",
      hint: "Telegram hash is missing. Open via a Telegram Web App button (not a plain link).",
    };
  }

  params.delete("hash");

  // Telegram spec requires strict ASCII / lexicographical key sorting (same as Python sorted())
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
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
    return {
      user: null,
      reason: "hash_mismatch",
      hint: "BOT_TOKEN on Vercel does not match the bot that opened this Mini App. Update BOT_TOKEN and redeploy.",
    };
  }

  if (maxAgeSeconds > 0) {
    const authDate = Number(params.get("auth_date") || 0);
    const now = Math.floor(Date.now() / 1000);
    if (!authDate || now - authDate > maxAgeSeconds) {
      return {
        user: null,
        reason: "expired_auth_date",
        hint: "Your Telegram session expired. Close and reopen the Mini App from your bot.",
      };
    }
  }

  const rawUser = params.get("user");
  if (!rawUser) {
    return {
      user: null,
      reason: "missing_user",
      hint: "Telegram user info is missing. Reopen the Mini App from your bot.",
    };
  }

  try {
    const user = JSON.parse(rawUser);
    if (!user || !user.id) {
      return {
        user: null,
        reason: "missing_user_id",
        hint: "Telegram user ID is missing. Reopen the Mini App from your bot.",
      };
    }
    return { user, reason: null, hint: null };
  } catch {
    return {
      user: null,
      reason: "invalid_user_json",
      hint: "Could not parse Telegram user profile. Reopen the Mini App from your bot.",
    };
  }
}

export function verifyInitData(initData, botToken, options = {}) {
  return verifyInitDataDetailed(initData, botToken, options).user;
}

// ── Signed Chrome / External Browser Session Tokens (Fernet) ──
export function createBrowserSessionToken(user, rawSecret, ttlSeconds = 604800) {
  const secret = cleanEnv(rawSecret);
  if (!secret) {
    throw new Error("MINIAPP_SECRET is missing");
  }
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.max(300, Number(ttlSeconds || 604800));
  const payload = {
    typ: "browser_session",
    u: user.id,
    fn: user.first_name ? String(user.first_name).slice(0, 64) : "",
    un: user.username ? String(user.username).slice(0, 64) : "",
    i: now,
    e: now + ttl,
  };
  const token = fernetEncrypt(JSON.stringify(payload), secret);
  return { token, payload };
}

export function verifyBrowserSessionToken(token, rawSecret) {
  const secret = cleanEnv(rawSecret);
  if (!secret) {
    return {
      user: null,
      reason: "missing_secret",
      hint: "MINIAPP_SECRET is missing in Vercel Environment Variables.",
    };
  }
  if (!token || typeof token !== "string" || !token.trim()) {
    return {
      user: null,
      reason: "missing_session",
      hint: "Browser session is missing. Open the Mini App from Telegram to connect.",
    };
  }
  try {
    const data = JSON.parse(fernetDecrypt(token.trim(), secret, 0));
    if (!data || data.typ !== "browser_session" || !data.u) {
      return {
        user: null,
        reason: "invalid_session",
        hint: "Browser session is invalid. Reopen the Mini App from Telegram.",
      };
    }
    const now = Math.floor(Date.now() / 1000);
    if (!data.e || Number(data.e) < now) {
      return {
        user: null,
        reason: "expired_session",
        hint: "Your Chrome session expired. Reopen the Mini App from Telegram to reconnect.",
      };
    }
    return {
      user: {
        id: data.u,
        first_name: data.fn || "",
        username: data.un || "",
      },
      reason: null,
      hint: null,
    };
  } catch {
    return {
      user: null,
      reason: "invalid_session",
      hint: "Could not verify Chrome session. Reopen the Mini App from Telegram.",
    };
  }
}

export function resolveAuth(body, rawBotToken, rawSecret) {
  const safeBody = body && typeof body === "object" ? body : {};
  if (safeBody.initData && typeof safeBody.initData === "string" && safeBody.initData.trim()) {
    const res = verifyInitDataDetailed(safeBody.initData, rawBotToken);
    return { ...res, source: "telegram" };
  }
  if (safeBody.sessionToken && typeof safeBody.sessionToken === "string" && safeBody.sessionToken.trim()) {
    const res = verifyBrowserSessionToken(safeBody.sessionToken, rawSecret);
    return { ...res, source: "browser" };
  }
  return {
    user: null,
    source: "none",
    reason: "missing_init_data",
    hint: "Open this Mini App from your Telegram bot to connect your Chrome session.",
  };
}

export function sanitizeId(id) {
  if (!id || typeof id !== "string") return null;
  const trimmed = id.trim();
  // Restrict to safe URL-base64 chars to prevent Firebase path traversal
  return /^[A-Za-z0-9_-]{8,64}$/.test(trimmed) ? trimmed : null;
}
