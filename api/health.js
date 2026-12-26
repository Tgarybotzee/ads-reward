// api/health.js
// Safe, non-secret deployment health check for verifying Vercel env vars & Firebase reachability

import { cleanEnv } from "./_lib/telegram.js";
import { fernetEncrypt, fernetDecrypt } from "./_lib/fernet.js";
import { fbGet, parseAdminIds, getAdsConfig } from "./_lib/firebase.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  try {
    const botToken = cleanEnv(process.env.BOT_TOKEN);
    const botUsername = cleanEnv(process.env.BOT_USERNAME);
    const firebaseUrl = cleanEnv(process.env.BOT_FIREBASE_URL);
    const rawSecret = String(process.env.MINIAPP_SECRET || "");
    const secret = cleanEnv(rawSecret);

    let fernetValid = false;
    let fernetHint = null;
    if (!secret) {
      fernetHint = "missing";
    } else {
      try {
        const sample = fernetEncrypt("ok", secret);
        fernetValid = fernetDecrypt(sample, secret) === "ok";
      } catch (e) {
        fernetValid = false;
        fernetHint = e && e.message ? e.message : "invalid_key";
      }
    }

    let firebaseReachable = false;
    let firebaseError = null;
    if (firebaseUrl) {
      try {
        await fbGet("unlock_tokens/__healthcheck__");
        firebaseReachable = true;
      } catch (err) {
        firebaseReachable = false;
        firebaseError = err && err.message ? err.message : "unreachable";
      }
    }

    const ads = getAdsConfig(false);
    const botTokenFormatOk = /^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(botToken);
    const adminIdsCount = parseAdminIds().size;

    const issues = [];
    if (!botToken) issues.push("BOT_TOKEN is missing on Vercel");
    else if (!botTokenFormatOk) issues.push("BOT_TOKEN format looks wrong (check for spaces/truncation)");
    if (!botUsername) issues.push("BOT_USERNAME is missing on Vercel");
    if (!firebaseUrl) issues.push("BOT_FIREBASE_URL is missing on Vercel");
    else if (!firebaseReachable) issues.push(`Firebase unreachable (${firebaseError || "check rules/URL"})`);
    if (!secret) issues.push("MINIAPP_SECRET is missing on Vercel");
    else if (!fernetValid) issues.push(`MINIAPP_SECRET is not a valid 32-byte Fernet key (${fernetHint})`);

    return res.status(issues.length === 0 ? 200 : 500).json({
      ok: issues.length === 0,
      checks: {
        has_bot_token: Boolean(botToken),
        bot_token_format_ok: botTokenFormatOk,
        has_bot_username: Boolean(botUsername),
        has_firebase_url: Boolean(firebaseUrl),
        firebase_reachable: firebaseReachable,
        has_miniapp_secret: Boolean(secret),
        miniapp_secret_had_py_bytes_prefix: rawSecret.trim().startsWith("b'") || rawSecret.trim().startsWith('b"'),
        fernet_valid: fernetValid,
        fernet_hint: fernetHint,
        admin_ids_count: adminIdsCount,
        ads_enabled: ads.enabled,
        ad_zone: ads.zone || null,
        ad_sw_path: ads.sw_path || null,
      },
      issues,
    });
  } catch (err) {
    console.error("health crash:", err);
    return res.status(500).json({
      ok: false,
      error: err && err.message ? err.message : "Health check failed",
    });
  }
}
