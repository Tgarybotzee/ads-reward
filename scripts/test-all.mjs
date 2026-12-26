// scripts/test-all.mjs
// Verifies Node <-> Python Fernet compatibility, initData HMAC, sanitization, stats & API handlers

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fernetEncrypt, fernetDecrypt, generateFernetKey } from "../api/_lib/fernet.js";
import { verifyInitData, sanitizeId } from "../api/_lib/telegram.js";
import { computeImpressionStats } from "../api/_lib/firebase.js";
import statusHandler from "../api/status.js";
import unlockHandler from "../api/unlock.js";
import adHandler from "../api/ad.js";

function makeInitData(user, botToken, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams();
  params.set("auth_date", String(authDate));
  params.set("query_id", "AAHdF6IQAAAAAN0XohDhrOrc");
  params.set("user", JSON.stringify(user));

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(obj) { this.body = obj; return this; },
    send(str) { this.body = str; return this; },
  };
  return res;
}

// 1. Test Fernet round-trip with Python cryptography.fernet
console.log("1) Testing Node <-> Python Fernet compatibility...");
const key = generateFernetKey();
assert.equal(key.length, 44, "Fernet key must be 44 URL-safe base64 chars");
const payload = JSON.stringify({ u: 123456789, i: 1700000000, e: 1700003600, n: "deadbeef" });
const nodeToken = fernetEncrypt(payload, key);

// Node decrypts Node
assert.equal(fernetDecrypt(nodeToken, key), payload);

// Python decrypts Node token & encrypts a new token
const pyOut = execFileSync(
  "python3",
  [
    "-c",
    `
import sys, json
from cryptography.fernet import Fernet
key = sys.argv[1].encode()
tok = sys.argv[2].encode()
f = Fernet(key)
dec = f.decrypt(tok).decode()
re_tok = f.encrypt(b'{"from":"python","ok":true}').decode()
print(json.dumps({"dec": dec, "py_tok": re_tok}))
`,
    key,
    nodeToken,
  ],
  { encoding: "utf8" }
);
const { dec, py_tok } = JSON.parse(pyOut);
assert.equal(dec, payload, "Python must decrypt Node Fernet token");
assert.equal(fernetDecrypt(py_tok, key), '{"from":"python","ok":true}', "Node must decrypt Python Fernet token");

// Tampered token rejected
const badToken = nodeToken.slice(0, -4) + (nodeToken.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
assert.throws(() => fernetDecrypt(badToken, key), /HMAC|version|too short|Decryption/i);
console.log("   PASS: Node <-> Python Fernet 100% compatible!");

// 2. Test Telegram initData HMAC verification
console.log("2) Testing Telegram initData verification...");
const { verifyInitDataDetailed } = await import("../api/_lib/telegram.js");
const healthHandler = (await import("../api/health.js")).default;
const botToken = "7573902454:AAFakeTokenForTestingOnly123456789";
const testUser = { id: 987654321, first_name: "Aarav 🚀" };
const validInitData = makeInitData(testUser, botToken);
assert.deepEqual(verifyInitData(validInitData, botToken), testUser);
// Trimmed & unquoted BOT_TOKEN must still verify
assert.deepEqual(verifyInitData(validInitData, `  "${botToken}"\n`), testUser);
// Older auth_date (>24h) allowed by default to prevent stale-tab rejections
const oldInitData = makeInitData(testUser, botToken, Math.floor(Date.now() / 1000) - 90000);
assert.deepEqual(verifyInitData(oldInitData, botToken), testUser);
// Explicit maxAgeSeconds still enforces expiry when requested
assert.equal(
  verifyInitDataDetailed(oldInitData, botToken, { maxAgeSeconds: 3600 }).reason,
  "expired_auth_date"
);
// Clear diagnostic reasons (no secrets leaked)
assert.equal(verifyInitDataDetailed(validInitData, "").reason, "missing_bot_token");
assert.equal(verifyInitDataDetailed("", botToken).reason, "missing_init_data");
assert.equal(verifyInitDataDetailed(validInitData, "wrong-token").reason, "hash_mismatch");
assert.equal(verifyInitData(validInitData.replace("Aarav", "Eve"), botToken), null);

// Telegram Bot API 8.0+ initData with signature & underscore keys (ASCII sort)
const v8Params = new URLSearchParams({
  auth_date: String(Math.floor(Date.now() / 1000)),
  chat_instance: "-123456789",
  chat_type: "private",
  query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
  signature: "AbCdEf_123456-7890",
  user: JSON.stringify(testUser),
});
const v8Check = [...v8Params.entries()]
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([k, v]) => `${k}=${v}`)
  .join("\n");
const v8Secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
v8Params.set("hash", crypto.createHmac("sha256", v8Secret).update(v8Check).digest("hex"));
assert.deepEqual(verifyInitData(v8Params.toString(), botToken), testUser);
console.log("   PASS: initData verification is timing-safe, strict, and resilient!");

// 3. Test sanitizeId path traversal protection
console.log("3) Testing ID sanitization...");
assert.equal(sanitizeId("../../users/123"), null);
assert.equal(sanitizeId("abc"), null);
assert.equal(sanitizeId("aB12_cD34-eF"), "aB12_cD34-eF");
console.log("   PASS: Path traversal blocked!");

// 4. Test impression stats & streak calculation
console.log("4) Testing impression stats & streak...");
const now = Math.floor(Date.now() / 1000);
const impressions = {
  a: { ts: now - 600 },
  b: { ts: now - 3600 },
  c: { ts: now - 86400 },
  d: { ts: now - 2 * 86400 },
};
const stats = computeImpressionStats(impressions, { maxCredits: 2, windowHours: 24 });
assert.equal(stats.todayCount, 2);
assert.equal(stats.totalEarned, 4);
assert.ok(stats.nextResetAt > now);
assert.ok(stats.streakDays >= 2);
console.log("   PASS: Streak & 24h reset math verified!");

// 5. End-to-end API handler tests with mocked Firebase RTDB
console.log("5) Testing /api/status, /api/unlock (idempotency & cap), and /api/ad...");
process.env.BOT_TOKEN = botToken;
process.env.BOT_USERNAME = "TestBoostBot";
process.env.BOT_FIREBASE_URL = "https://mock-rtdb.firebaseio.com";
process.env.MINIAPP_SECRET = key;
process.env.AD_DURATION_SECONDS = "5";
process.env.UNLOCK_TTL_SECONDS = "3600";
process.env.MAX_CREDITS_PER_DAY = "5";

const db = {
  users: { 987654321: { credits: 12 } },
  impressions: { 987654321: { k1: { ts: now - 300 } } },
  unlock_tokens: {},
  used_unlock_tokens: {},
  unlock_requests: {},
};

function getByPath(path) {
  return path.split("/").reduce((acc, p) => (acc && p in acc ? acc[p] : null), db);
}
function setByPath(path, val) {
  const parts = path.split("/");
  const last = parts.pop();
  let cur = db;
  for (const p of parts) {
    if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
    cur = cur[p];
  }
  cur[last] = val;
}

const origFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^\//, "").replace(/\.json$/, "");
  const method = (opts.method || "GET").toUpperCase();
  if (method === "GET") {
    return new Response(JSON.stringify(getByPath(path)), { status: 200 });
  }
  if (method === "PUT") {
    const body = JSON.parse(opts.body);
    setByPath(path, body);
    return new Response(JSON.stringify(body), { status: 200 });
  }
  return new Response("{}", { status: 200 });
};

try {
  // Status check (also test raw JSON string body parsing)
  const stRes = makeMockRes();
  await statusHandler(
    { method: "POST", body: JSON.stringify({ initData: validInitData }) },
    stRes
  );
  assert.equal(stRes.statusCode, 200);
  assert.equal(stRes.body.balance, 12);
  assert.equal(stRes.body.today_count, 1);
  assert.equal(stRes.body.is_admin, false);
  assert.equal(stRes.body.ads.enabled, true);
  assert.equal(stRes.body.ads.tag_src, "https://quge5.com/88/tag.min.js");
  assert.equal(stRes.body.ads.zone, "327593");
  assert.equal(stRes.body.ads.sw_path, "/sw.js");

  // /api/health check (no secrets leaked)
  const healthRes = makeMockRes();
  await healthHandler({}, healthRes);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.checks.firebase_reachable, true);
  assert.equal(healthRes.body.checks.fernet_valid, true);
  assert.ok(!JSON.stringify(healthRes.body).includes(botToken), "Health must never leak BOT_TOKEN");
  assert.ok(!JSON.stringify(healthRes.body).includes(key), "Health must never leak MINIAPP_SECRET");

  // Chrome handoff session creation (POST /api/session) & browser-only auth
  console.log("6) Testing Chrome handoff (/api/session) & browser sessionToken auth...");
  const sessionHandler = (await import("../api/session.js")).default;
  const { verifyBrowserSessionToken } = await import("../api/_lib/telegram.js");
  const sessRes = makeMockRes();
  await sessionHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app", "x-forwarded-proto": "https" },
      body: { initData: validInitData },
    },
    sessRes
  );
  assert.equal(sessRes.statusCode, 200);
  assert.equal(sessRes.body.user.id, 987654321);
  assert.equal(sessRes.body.is_admin, false);
  assert.equal(sessRes.body.ads.enabled, true);
  assert.ok(sessRes.body.browser_url.startsWith("https://demo.vercel.app/?session="));
  assert.ok(sessRes.body.chrome_intent_url.includes("package=com.android.chrome"));
  const chromeSessionToken = sessRes.body.session_token;

  // Verify tampered session rejected
  assert.equal(
    verifyBrowserSessionToken(chromeSessionToken.slice(0, -4) + "AAAA", key).user,
    null
  );

  // /api/status works in Chrome with ONLY sessionToken (no initData!)
  const chromeSt = makeMockRes();
  await statusHandler(
    { method: "POST", body: { sessionToken: chromeSessionToken } },
    chromeSt
  );
  assert.equal(chromeSt.statusCode, 200);
  assert.equal(chromeSt.body.auth_source, "browser");
  assert.equal(chromeSt.body.user.id, 987654321);
  assert.equal(chromeSt.body.balance, 12);
  assert.equal(chromeSt.body.ads.enabled, true);

  // /api/unlock works in Chrome with ONLY sessionToken (no initData!)
  const chromeUnlock = makeMockRes();
  await unlockHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app" },
      body: { sessionToken: chromeSessionToken, request_id: "chrome_req_12345" },
    },
    chromeUnlock
  );
  assert.equal(chromeUnlock.statusCode, 200);
  assert.ok(chromeUnlock.body.link.includes("/api/ad?id="));

  // Regression tests: non-Fernet MINIAPP_SECRET, Python b'...' repr, and missing MINIAPP_SECRET must NOT crash /api/session
  process.env.MINIAPP_SECRET = "plain-non-fernet-secret";
  const plainSessRes = makeMockRes();
  await sessionHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app", "x-forwarded-proto": "https, http" },
      body: { initData: validInitData },
    },
    plainSessRes
  );
  assert.equal(plainSessRes.statusCode, 200);
  assert.equal(plainSessRes.body.session_mode, "hmac");
  assert.ok(plainSessRes.body.session_token.startsWith("bs1."));
  assert.equal(plainSessRes.body.browser_url.startsWith("https://demo.vercel.app/?session="), true);
  // Tampered bs1 token rejected
  assert.equal(
    verifyBrowserSessionToken(plainSessRes.body.session_token.slice(0, -3) + "xxx", "plain-non-fernet-secret").user,
    null
  );
  // /api/status verifies bs1 token seamlessly
  const bs1St = makeMockRes();
  await statusHandler(
    { method: "POST", body: { sessionToken: plainSessRes.body.session_token } },
    bs1St
  );
  assert.equal(bs1St.statusCode, 200);
  assert.equal(bs1St.body.user.id, 987654321);

  // Missing MINIAPP_SECRET still succeeds via BOT_TOKEN-derived HMAC fallback
  delete process.env.MINIAPP_SECRET;
  const noSecSess = makeMockRes();
  await sessionHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app" },
      body: { initData: validInitData },
    },
    noSecSess
  );
  assert.equal(noSecSess.statusCode, 200);
  assert.equal(noSecSess.body.session_mode, "hmac");

  // Python bytes literal b'...' wrapped Fernet key still uses Fernet cleanly
  process.env.MINIAPP_SECRET = `b'${key}'`;
  const pyBytesSess = makeMockRes();
  await sessionHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app" },
      body: { initData: validInitData },
    },
    pyBytesSess
  );
  assert.equal(pyBytesSess.statusCode, 200);
  assert.equal(pyBytesSess.body.session_mode, "fernet");
  process.env.MINIAPP_SECRET = key;
  console.log("   PASS: Chrome session handoff, HMAC fallback & browser-only auth verified!");

  // Unlock token creation + idempotent retry
  const unRes1 = makeMockRes();
  await unlockHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app" },
      body: { initData: validInitData, request_id: "req_abc123456" },
    },
    unRes1
  );
  assert.equal(unRes1.statusCode, 200);
  assert.equal(unRes1.body.reused, false);
  const unlockId = unRes1.body.unlock_id;
  assert.ok(unRes1.body.link.includes(`/api/ad?id=${unlockId}`));

  const unRes2 = makeMockRes();
  await unlockHandler(
    {
      method: "POST",
      headers: { host: "demo.vercel.app" },
      body: { initData: validInitData, request_id: "req_abc123456" },
    },
    unRes2
  );
  assert.equal(unRes2.statusCode, 200);
  assert.equal(unRes2.body.reused, true);
  assert.equal(unRes2.body.unlock_id, unlockId, "Idempotent retry must return same token");

  // Pending token status check via /api/status
  const pendRes = makeMockRes();
  await statusHandler(
    { method: "POST", body: { initData: validInitData, pending_unlock_id: unlockId } },
    pendRes
  );
  assert.equal(pendRes.body.pending_unlock_status, "valid");

  // Ad page valid (non-admin MUST receive exact ad script & sw_path)
  const adRes = makeMockRes();
  await adHandler({ query: { id: unlockId } }, adRes);
  assert.equal(adRes.statusCode, 200);
  assert.ok(adRes.body.includes(`https://t.me/TestBoostBot?start=claim_${unlockId}`));
  assert.ok(
    adRes.body.includes('<script src="https://quge5.com/88/tag.min.js" data-zone="327593" async data-cfasync="false"></script>'),
    "Non-admin ad page must include exact quge5 ad script"
  );
  assert.ok(adRes.body.includes('"/sw.js"'), "Non-admin ad page must register /sw.js");

  // Admin gating tests: ADMIN_IDS env var, admins/<uid> node, and users/<uid>.is_admin
  console.log("7) Testing strict admin ad-free gating (Telegram & Chrome)...");
  process.env.ADMIN_IDS = "987654321";
  const adminStEnv = makeMockRes();
  await statusHandler({ method: "POST", body: { initData: validInitData } }, adminStEnv);
  assert.equal(adminStEnv.body.is_admin, true);
  assert.equal(adminStEnv.body.ads.enabled, false);
  assert.equal(adminStEnv.body.ads.tag_src, undefined, "Admin response must not expose ad tag URL");

  // Admin via Chrome sessionToken must also get zero ads!
  const adminChromeSt = makeMockRes();
  await statusHandler({ method: "POST", body: { sessionToken: chromeSessionToken } }, adminChromeSt);
  assert.equal(adminChromeSt.body.is_admin, true);
  assert.equal(adminChromeSt.body.ads.enabled, false);

  const adminAdEnv = makeMockRes();
  await adHandler({ query: { id: unlockId } }, adminAdEnv);
  assert.equal(adminAdEnv.statusCode, 200);
  assert.ok(!adminAdEnv.body.includes("quge5.com/88/tag.min.js"), "Admin ad page must NEVER include ad script");
  assert.ok(adminAdEnv.body.includes("Admin • Ad-Free"), "Admin ad page should show Ad-Free badge");

  // Reset env and test Firebase admins/<uid>
  delete process.env.ADMIN_IDS;
  db.admins = { 987654321: true };
  const adminStNode = makeMockRes();
  await statusHandler({ method: "POST", body: { initData: validInitData } }, adminStNode);
  assert.equal(adminStNode.body.is_admin, true);
  assert.equal(adminStNode.body.ads.enabled, false);

  // Test Firebase users/<uid>.role === 'admin'
  delete db.admins;
  db.users[987654321].role = "admin";
  const adminStRole = makeMockRes();
  await statusHandler({ method: "POST", body: { initData: validInitData } }, adminStRole);
  assert.equal(adminStRole.body.is_admin, true);
  assert.equal(adminStRole.body.ads.enabled, false);
  delete db.users[987654321].role;

  // Verify public/sw.js exists with exact uploaded zoneId
  const fs = await import("node:fs");
  const swContent = fs.readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.ok(swContent.includes("12570374") && swContent.includes("3nbf4.com"), "public/sw.js must contain uploaded worker");
  console.log("   PASS: Admin ad-free gating & public/sw.js verified!");

  // Mark claimed and verify status + ad page
  db.used_unlock_tokens[unlockId] = true;
  const claimedSt = makeMockRes();
  await statusHandler(
    { method: "POST", body: { initData: validInitData, pending_unlock_id: unlockId } },
    claimedSt
  );
  assert.equal(claimedSt.body.pending_unlock_status, "claimed");

  const claimedAd = makeMockRes();
  await adHandler({ query: { id: unlockId } }, claimedAd);
  assert.equal(claimedAd.statusCode, 200);
  assert.ok(claimedAd.body.includes("Reward Already Claimed!"));

  // Path traversal attempt on ad page
  const badAd = makeMockRes();
  await adHandler({ query: { id: "../../users/987654321" } }, badAd);
  assert.equal(badAd.statusCode, 400);

  // Daily cap enforcement (429)
  db.impressions[987654321] = {
    a: { ts: now - 10 },
    b: { ts: now - 20 },
    c: { ts: now - 30 },
    d: { ts: now - 40 },
    e: { ts: now - 50 },
  };
  const capRes = makeMockRes();
  await unlockHandler(
    { method: "POST", headers: { host: "demo.vercel.app" }, body: { initData: validInitData } },
    capRes
  );
  assert.equal(capRes.statusCode, 429);
  assert.ok(capRes.body.next_reset_at > now);

  console.log("   PASS: All API endpoints & edge cases verified!");
} finally {
  global.fetch = origFetch;
}

console.log("\nALL TESTS PASSED!");
