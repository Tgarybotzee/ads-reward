// api/status.js
// Returns user's verified balance, today's progress, streak, recent rewards, and pending token status

import { verifyInitData, sanitizeId } from "./_lib/telegram.js";
import {
  fbGet,
  computeImpressionStats,
  verifyUnlockTokenStatus,
  isAdminFromData,
  getAdsConfig,
} from "./_lib/firebase.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { initData, pending_unlock_id: rawPendingId } = req.body || {};
  const user = verifyInitData(initData || "", process.env.BOT_TOKEN);
  if (!user || !user.id) {
    return res.status(401).json({ error: "Invalid initData" });
  }

  const uid = user.id;
  const pendingId = sanitizeId(rawPendingId);

  try {
    const [userData, impressions, adminFlag, pendingResult] = await Promise.all([
      fbGet(`users/${uid}`),
      fbGet(`impressions/${uid}`),
      fbGet(`admins/${uid}`).catch(() => null),
      pendingId ? verifyUnlockTokenStatus(pendingId) : Promise.resolve(null),
    ]);

    const balance = Number((userData && userData.credits) || 0);
    const stats = computeImpressionStats(impressions);
    const isAdmin = isAdminFromData(uid, userData, adminFlag);
    const ads = getAdsConfig(isAdmin);

    let pendingUnlockStatus = null;
    if (pendingResult) {
      if (
        pendingResult.status === "valid" &&
        String(pendingResult.payload?.u) !== String(uid)
      ) {
        pendingUnlockStatus = "invalid";
      } else {
        pendingUnlockStatus = pendingResult.status; // "valid" | "claimed" | "expired" | "invalid"
      }
    }

    return res.status(200).json({
      balance,
      today_count: stats.todayCount,
      max_credits: stats.maxCredits,
      window_hours: stats.windowHours,
      next_reset_at: stats.nextResetAt,
      streak_days: stats.streakDays,
      total_earned: stats.totalEarned,
      recent_activity: stats.recentActivity,
      pending_unlock_status: pendingUnlockStatus,
      is_admin: isAdmin,
      ads,
      server_time: stats.now,
    });
  } catch (err) {
    console.error("status error:", err);
    return res.status(503).json({
      error: "Temporarily unable to sync with server. Your local score is safe.",
      retryable: true,
    });
  }
}
