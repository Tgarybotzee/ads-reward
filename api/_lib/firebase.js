// api/_lib/firebase.js
// Shared Firebase Realtime Database REST helpers + Fernet unlock token lifecycle

import crypto from "crypto";
import { fernetEncrypt, fernetDecrypt } from "./fernet.js";
import { sanitizeId, cleanEnv } from "./telegram.js";

function getFirebaseBase() {
  const url = cleanEnv(process.env.BOT_FIREBASE_URL);
  if (!url) throw new Error("BOT_FIREBASE_URL is missing");
  return url.replace(/\/$/, "");
}

function getSecret() {
  const secret = cleanEnv(process.env.MINIAPP_SECRET);
  if (!secret) throw new Error("MINIAPP_SECRET is missing");
  return secret;
}

function buildFirebaseUrl(path) {
  const cleanPath = String(path).replace(/^\/+/, "");
  const base = `${getFirebaseBase()}/${cleanPath}.json`;
  const auth = cleanEnv(process.env.BOT_FIREBASE_AUTH);
  if (auth) {
    return `${base}?auth=${encodeURIComponent(auth)}`;
  }
  return base;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ── Fernet payload helpers (compatible with Python cryptography.fernet) ──
export function encryptPayload(obj) {
  return fernetEncrypt(JSON.stringify(obj), getSecret());
}

export function decryptPayload(token) {
  return JSON.parse(fernetDecrypt(token, getSecret(), 0));
}

// ── Firebase REST helpers ──
export async function fbGet(path) {
  const r = await fetchWithTimeout(buildFirebaseUrl(path));
  if (!r.ok) {
    throw new Error(`Firebase GET ${path}: ${r.status}`);
  }
  return r.json();
}

export async function fbSet(path, data) {
  const r = await fetchWithTimeout(buildFirebaseUrl(path), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) {
    throw new Error(`Firebase PUT ${path}: ${r.status}`);
  }
  return r.json();
}

export async function fbDelete(path) {
  const r = await fetchWithTimeout(buildFirebaseUrl(path), {
    method: "DELETE",
  });
  if (!r.ok) {
    throw new Error(`Firebase DELETE ${path}: ${r.status}`);
  }
}

// ── Streak & 24h impression window helpers ──
export function computeImpressionStats(impressionsObj, options = {}) {
  const now = Math.floor(Date.now() / 1000);
  const windowHours = Number(options.windowHours ?? process.env.WINDOW_HOURS ?? 24);
  const windowSeconds = windowHours * 3600;
  const maxCredits = Number(options.maxCredits ?? process.env.MAX_CREDITS_PER_DAY ?? 5);

  const entries = impressionsObj ? Object.values(impressionsObj) : [];
  const timestamps = entries
    .map((e) => (typeof e === "number" ? e : Number(e && e.ts)))
    .filter((ts) => Number.isFinite(ts) && ts > 0)
    .sort((a, b) => b - a);

  const recentTimestamps = timestamps.filter((ts) => ts > now - windowSeconds);
  const todayCount = recentTimestamps.length;

  // When the oldest impression in the active window rolls off, 1 new slot opens
  let nextResetAt = null;
  if (todayCount >= maxCredits && recentTimestamps.length > 0) {
    const oldestInWindow = recentTimestamps[recentTimestamps.length - 1];
    nextResetAt = oldestInWindow + windowSeconds;
  }

  // Consecutive UTC day streak (counts today or yesterday as active)
  const dayKeys = new Set(
    timestamps.map((ts) => {
      const d = new Date(ts * 1000);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
        d.getUTCDate()
      ).padStart(2, "0")}`;
    })
  );

  let streakDays = 0;
  const cursor = new Date(now * 1000);
  const toKey = (d) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
      d.getUTCDate()
    ).padStart(2, "0")}`;

  if (!dayKeys.has(toKey(cursor))) {
    // Allow streak to stay alive if user earned yesterday
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  while (dayKeys.has(toKey(cursor))) {
    streakDays++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  return {
    now,
    todayCount,
    maxCredits,
    windowHours,
    nextResetAt,
    totalEarned: timestamps.length,
    streakDays,
    recentActivity: timestamps.slice(0, 6),
  };
}

// ── Unlock token lifecycle ──
export async function createUnlockToken(uid, ttlSeconds = 3600, requestId = null) {
  const safeReqId = sanitizeId(requestId);
  const now = Math.floor(Date.now() / 1000);

  // Idempotency: if the client retried after a flaky network drop, reuse the same token
  if (safeReqId) {
    try {
      const existing = await fbGet(`unlock_requests/${uid}/${safeReqId}`);
      if (existing && existing.unlock_id && existing.expires_at > now) {
        const verified = await verifyUnlockTokenStatus(existing.unlock_id);
        if (verified.status === "valid") {
          return {
            id: existing.unlock_id,
            payload: verified.payload,
            reused: true,
          };
        }
      }
    } catch {
      // Non-fatal: continue creating a fresh token
    }
  }

  const id = crypto.randomBytes(9).toString("base64url"); // 12 URL-safe chars
  const payload = {
    u: uid,
    i: now,
    e: now + ttlSeconds,
    n: crypto.randomBytes(4).toString("hex"),
  };

  const encrypted = encryptPayload(payload);
  await fbSet(`unlock_tokens/${id}`, {
    data: encrypted,
    created_at: now,
  });

  if (safeReqId) {
    // Best-effort idempotency record (isolated from bot tables)
    fbSet(`unlock_requests/${uid}/${safeReqId}`, {
      unlock_id: id,
      expires_at: payload.e,
      created_at: now,
    }).catch(() => {});
  }

  return { id, payload, reused: false };
}

export async function verifyUnlockTokenStatus(rawId) {
  const id = sanitizeId(rawId);
  if (!id) return { status: "invalid", payload: null };

  const [stored, used] = await Promise.all([
    fbGet(`unlock_tokens/${id}`),
    fbGet(`used_unlock_tokens/${id}`),
  ]);

  if (used) {
    return { status: "claimed", payload: null };
  }
  if (!stored || !stored.data) {
    return { status: "invalid", payload: null };
  }

  try {
    const data = decryptPayload(stored.data);
    const now = Math.floor(Date.now() / 1000);
    if (!data || !data.u || !data.e || data.e < now) {
      return { status: "expired", payload: data || null };
    }
    return { status: "valid", payload: data };
  } catch {
    return { status: "invalid", payload: null };
  }
}

export async function verifyUnlockToken(rawId) {
  const result = await verifyUnlockTokenStatus(rawId);
  return result.status === "valid" ? result.payload : null;
}

// ── Admin & Ads helpers ──
export function parseAdminIds(envValue = process.env.ADMIN_IDS) {
  const cleaned = cleanEnv(envValue);
  if (!cleaned) return new Set();
  return new Set(
    cleaned
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
  );
}

export function isAdminFromData(uid, userData = null, adminFlag = null) {
  if (uid === null || uid === undefined) return false;
  const uidStr = String(uid).trim();
  if (parseAdminIds().has(uidStr)) return true;
  if (adminFlag === true || adminFlag === 1 || adminFlag === "true") return true;
  if (adminFlag && typeof adminFlag === "object" && adminFlag.enabled !== false) {
    return true;
  }
  if (userData && typeof userData === "object") {
    if (userData.is_admin === true || userData.admin === true) return true;
    if (typeof userData.role === "string" && userData.role.toLowerCase() === "admin") {
      return true;
    }
  }
  return false;
}

export async function isAdminUser(uid) {
  if (uid === null || uid === undefined) return false;
  if (parseAdminIds().has(String(uid).trim())) return true;
  try {
    const [userData, adminFlag] = await Promise.all([
      fbGet(`users/${uid}`),
      fbGet(`admins/${uid}`),
    ]);
    return isAdminFromData(uid, userData, adminFlag);
  } catch {
    return false;
  }
}

export function getAdsConfig(isAdmin = false) {
  const adsFlag = cleanEnv(process.env.ADS_ENABLED ?? "true").toLowerCase();
  const adsEnabled = !isAdmin && adsFlag !== "false" && adsFlag !== "0";
  if (!adsEnabled) {
    return { enabled: false };
  }
  return {
    enabled: true,
    tag_src: cleanEnv(process.env.AD_TAG_SRC) || "https://quge5.com/88/tag.min.js",
    zone: cleanEnv(process.env.AD_ZONE) || "327593",
    sw_path: cleanEnv(process.env.AD_SW_PATH) || "/sw.js",
    refresh_seconds: Math.max(10, Number(cleanEnv(process.env.AD_REFRESH_SECONDS) || 30)),
  };
}

