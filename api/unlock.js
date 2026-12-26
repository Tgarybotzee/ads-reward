// api/unlock.js
// Creates (or idempotently reuses) an encrypted unlock token and returns the ad page link

import {
  resolveAuth,
  parseRequestBody,
} from "./_lib/telegram.js";
import {
  fbGet,
  computeImpressionStats,
  createUnlockToken,
  isAdminFromData,
  getAdsConfig,
} from "./_lib/firebase.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = parseRequestBody(req);
  const { request_id: requestId } = body;
  const auth = resolveAuth(body, process.env.BOT_TOKEN, process.env.MINIAPP_SECRET);
  if (!auth.user || !auth.user.id) {
    console.warn("unlock auth failed:", auth.source, auth.reason);
    return res.status(401).json({
      error: auth.source === "browser" ? "Session expired" : "Invalid initData",
      reason: auth.reason,
      hint: auth.hint,
    });
  }

  const uid = auth.user.id;

  try {
    const [userData, impressions, adminFlag] = await Promise.all([
      fbGet(`users/${uid}`),
      fbGet(`impressions/${uid}`),
      fbGet(`admins/${uid}`).catch(() => null),
    ]);

    const stats = computeImpressionStats(impressions);
    const balance = Number((userData && userData.credits) || 0);
    const isAdmin = isAdminFromData(uid, userData, adminFlag);
    const ads = getAdsConfig(isAdmin);

    // Enforce 24h cap BEFORE creating a token
    if (stats.todayCount >= stats.maxCredits) {
      return res.status(429).json({
        error: "You've reached today's full goal! Come back soon for more.",
        limit: stats.maxCredits,
        window_hours: stats.windowHours,
        today_count: stats.todayCount,
        balance,
        next_reset_at: stats.nextResetAt,
        is_admin: isAdmin,
        ads,
        server_time: stats.now,
      });
    }

    const ttl = Number(process.env.UNLOCK_TTL_SECONDS || 3600);
    const { id, payload, reused } = await createUnlockToken(uid, ttl, requestId);

    const proto = req.headers["x-forwarded-proto"] || "https";
    const base = (
      process.env.PUBLIC_BASE_URL || `${proto}://${req.headers.host}`
    ).replace(/\/$/, "");
    const link = `${base}/api/ad?id=${encodeURIComponent(id)}`;

    return res.status(200).json({
      link,
      unlock_id: id,
      expires_in: Math.max(0, payload.e - stats.now),
      expires_at: payload.e,
      reused,
      balance,
      today_count: stats.todayCount,
      max_credits: stats.maxCredits,
      is_admin: isAdmin,
      ads,
      server_time: stats.now,
    });
  } catch (err) {
    console.error("unlock error:", err);
    return res.status(503).json({
      error: "Connection hiccup while preparing your link. Please retry.",
      retryable: true,
    });
  }
}
