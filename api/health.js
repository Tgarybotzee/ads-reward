// api/health.js
// Safe, non-secret deployment health check for verifying Vercel env vars & Firebase reachability

import { cleanEnv } from "./_lib/telegram.js";
import { fernetEncrypt, fernetDecrypt } from "./_lib/fernet.js";
import { fbGet, parseAdminIds, getAdsConfig } from "./_lib/firebase.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const botToken = cleanEnv(process.env.BOT_TOKEN);
  const botUsername = cleanEnv(process.env.BOT_USERNAME);
  const firebaseUrl = cleanEnv(process.env.BOT_FIREBASE_URL);
  const secret = cleanEnv(process.env.MINIAPP_SECRET);

  let fernetValid = false;
  if (secret) {
    try {
      const sample = fernetEncrypt("ok", secret);
      fernetValid = fernetDecrypt(sample, secret) === "ok";
    } catch {
      fernetValid = false;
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
  else if (!fernetValid) issues.push("MINIAPP_SECRET is not a valid 32-byte Fernet key");

  return res.status(issues.length === 0 ? 200 : 500).json({
    ok: issues.length === 0,
    checks: {
      has_bot_token: Boolean(botToken),
      bot_token_format_ok: botTokenFormatOk,
      has_bot_username: Boolean(botUsername),
      has_firebase_url: Boolean(firebaseUrl),
      firebase_reachable: firebaseReachable,
      has_miniapp_secret: Boolean(secret),
      fernet_valid: fernetValid,
      admin_ids_count: adminIdsCount,
      ads_enabled: ads.enabled,
      ad_zone: ads.zone || null,
      ad_sw_path: ads.sw_path || null,
    },
    issues,
  });
}
