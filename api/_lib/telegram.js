// api/_lib/telegram.js
// Timing-safe verification of Telegram WebApp initData + clear non-secret failure reasons

import crypto from "crypto";
import { fernetEncrypt, fernetDecrypt } from "./fernet.js";

export function cleanEnv(value) {
  if (typeof value !== "string") return "";
  let v = value.trim();
  // Unwrap accidental Python bytes literal (e.g. b'abc...=' or b"abc...=")
  if (
    (v.startsWith("b'") && v.endsWith("'")) ||
    (v.startsWith('b"') && v.endsWith('"'))
  ) {
    v = v.slice(2, -1).trim();
  }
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

// Derive a stable HMAC-SHA256 signing key for Chrome session tokens (works even if MINIAPP_SECRET isn't 32B Fernet)
function deriveBrowserSigningKey(rawSecret, rawBotToken) {
  const secret = cleanEnv(rawSecret);
  const botToken = cleanEnv(rawBotToken);
  const material = secret || (botToken ? `browser-session:${botToken}` : "");
  if (!material) return null;
  return crypto.createHash("sha256").update(material).digest();
}

// ── Signed Chrome / External Browser Session Tokens (Fernet, with HMAC-SHA256 fallback) ──
export function createBrowserSessionToken(
  user,
  rawSecret,
  ttlSeconds = 604800,
  rawBotToken = process.env.BOT_TOKEN
) {
  const secret = cleanEnv(rawSecret);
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

  // Prefer Fernet when MINIAPP_SECRET is a valid 32-byte Fernet key
  if (secret) {
    try {
      const token = fernetEncrypt(JSON.stringify(payload), secret);
      return { token, payload, mode: "fernet" };
    } catch {
      // Fall through to HMAC-SHA256 signed token so Chrome handoff never crashes with 500
    }
  }

  const signingKey = deriveBrowserSigningKey(secret, rawBotToken);
  if (!signingKey) {
    throw new Error("MINIAPP_SECRET and BOT_TOKEN are both missing");
  }
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", signingKey)
    .update(`bs1.${encoded}`)
    .digest("base64url");
  return { token: `bs1.${encoded}.${sig}`, payload, mode: "hmac" };
}

export function verifyBrowserSessionToken(
  token,
  rawSecret,
  rawBotToken = process.env.BOT_TOKEN
) {
  if (!token || typeof token !== "string" || !token.trim()) {
    return {
      user: null,
      reason: "missing_session",
      hint: "Browser session is missing. Open the Mini App from Telegram to connect.",
    };
  }
  const cleanTok = token.trim();
  const secret = cleanEnv(rawSecret);
  let data = null;

  if (cleanTok.startsWith("bs1.")) {
    const signingKey = deriveBrowserSigningKey(secret, rawBotToken);
    if (!signingKey) {
      return {
        user: null,
        reason: "missing_secret",
        hint: "MINIAPP_SECRET or BOT_TOKEN is missing in Vercel Environment Variables.",
      };
    }
    const parts = cleanTok.split(".");
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      return {
        user: null,
        reason: "invalid_session",
        hint: "Browser session format is invalid. Reopen the Mini App from Telegram.",
      };
    }
    try {
      const expected = crypto
        .createHmac("sha256", signingKey)
        .update(`bs1.${parts[1]}`)
        .digest("base64url");
      const givenBuf = Buffer.from(parts[2], "utf8");
      const expBuf = Buffer.from(expected, "utf8");
      if (givenBuf.length !== expBuf.length || !crypto.timingSafeEqual(givenBuf, expBuf)) {
        return {
          user: null,
          reason: "invalid_session",
          hint: "Browser session signature mismatch. Reopen the Mini App from Telegram.",
        };
      }
      data = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch {
      return {
        user: null,
        reason: "invalid_session",
        hint: "Could not verify Chrome session. Reopen the Mini App from Telegram.",
      };
    }
  } else {
    if (!secret) {
      return {
        user: null,
        reason: "missing_secret",
        hint: "MINIAPP_SECRET is missing in Vercel Environment Variables.",
      };
    }
    try {
      data = JSON.parse(fernetDecrypt(cleanTok, secret, 0));
    } catch {
      return {
        user: null,
        reason: "invalid_session",
        hint: "Could not verify Chrome session. Reopen the Mini App from Telegram.",
      };
    }
  }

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
}

export function resolveAuth(body, rawBotToken, rawSecret) {
  const safeBody = body && typeof body === "object" ? body : {};
  if (safeBody.initData && typeof safeBody.initData === "string" && safeBody.initData.trim()) {
    const res = verifyInitDataDetailed(safeBody.initData, rawBotToken);
    return { ...res, source: "telegram" };
  }
  if (safeBody.sessionToken && typeof safeBody.sessionToken === "string" && safeBody.sessionToken.trim()) {
    const res = verifyBrowserSessionToken(safeBody.sessionToken, rawSecret, rawBotToken);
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
