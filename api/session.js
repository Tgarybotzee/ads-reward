// api/session.js
// Verifies Telegram initData, captures the user ID, and mints a signed session token for Chrome

import {
  verifyInitDataDetailed,
  parseRequestBody,
  cleanEnv,
  createBrowserSessionToken,
} from "./_lib/telegram.js";
import { fbGet, isAdminFromData, getAdsConfig } from "./_lib/firebase.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  try {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = parseRequestBody(req);
    const { initData } = body;
    const auth = verifyInitDataDetailed(initData || "", process.env.BOT_TOKEN);
    if (!auth.user || !auth.user.id) {
      console.warn("session auth failed:", auth.reason);
      return res.status(401).json({
        error: "Invalid initData",
        reason: auth.reason,
        hint: auth.hint,
      });
    }

    const user = auth.user;
    const uid = user.id;

    const secret = cleanEnv(process.env.MINIAPP_SECRET);
    const ttl = Number(cleanEnv(process.env.BROWSER_SESSION_TTL_SECONDS) || 604800); // 7 days default
    const { token, payload, mode } = createBrowserSessionToken(
      user,
      secret,
      ttl,
      process.env.BOT_TOKEN
    );

    if (mode !== "fernet") {
      console.warn(
        "session minted with HMAC fallback (MINIAPP_SECRET missing or not a 44-char Fernet key)"
      );
    }

    // Best-effort admin lookup (non-blocking if Firebase is briefly slow or unset)
    let userData = null;
    let adminFlag = null;
    try {
      [userData, adminFlag] = await Promise.all([
        fbGet(`users/${uid}`),
        fbGet(`admins/${uid}`).catch(() => null),
      ]);
    } catch {
      // Still return session so Chrome opens smoothly even if DB is temporarily slow
    }

    const isAdmin = isAdminFromData(uid, userData, adminFlag);
    const ads = getAdsConfig(isAdmin);

    const rawProto = String(req.headers?.["x-forwarded-proto"] || "https");
    const proto = rawProto.split(",")[0].trim() || "https";
    const host = String(req.headers?.host || "").trim();
    const base = (
      cleanEnv(process.env.PUBLIC_BASE_URL) || `${proto}://${host}`
    ).replace(/\/$/, "");

    const browserUrl = `${base}/?session=${encodeURIComponent(token)}`;
    const urlNoScheme = browserUrl.replace(/^https?:\/\//, "");
    const scheme = browserUrl.startsWith("http://") ? "http" : "https";
    const chromeIntentUrl = `intent://${urlNoScheme}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
      browserUrl
    )};end`;
    const iosChromeUrl = `googlechromes://${urlNoScheme}`;

    const botUsername = cleanEnv(process.env.BOT_USERNAME).replace(/[^A-Za-z0-9_]/g, "");

    return res.status(200).json({
      session_token: token,
      session_mode: mode,
      browser_url: browserUrl,
      chrome_intent_url: chromeIntentUrl,
      ios_chrome_url: iosChromeUrl,
      expires_at: payload.e,
      user: {
        id: uid,
        first_name: user.first_name || "",
        username: user.username || "",
      },
      bot_username: botUsername || null,
      is_admin: isAdmin,
      ads,
    });
  } catch (err) {
    console.error("session handler crash:", err);
    return res.status(500).json({
      error: "Failed to create Chrome session",
      hint: err && err.message ? err.message : "Unexpected server error. Check Vercel function logs.",
    });
  }
}
