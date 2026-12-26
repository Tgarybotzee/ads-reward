// api/ad.js
// Positive, sunlit countdown ad page with offline-resilient progress & reward link recovery

import { sanitizeId, cleanEnv } from "./_lib/telegram.js";
import {
  verifyUnlockTokenStatus,
  isAdminUser,
  getAdsConfig,
} from "./_lib/firebase.js";

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderStatusPage({ icon, title, message, botUsername, buttonLabel, tone = "sky" }) {
  const safeBot = String(botUsername || "").replace(/[^A-Za-z0-9_]/g, "");
  const backUrl = safeBot ? `https://t.me/${safeBot}` : null;
  const tones = {
    emerald: { bg: "#ECFDF5", fg: "#059669", btn: "linear-gradient(135deg, #10B981, #059669)" },
    amber: { bg: "#FEF3C7", fg: "#D97706", btn: "linear-gradient(135deg, #F59E0B, #D97706)" },
    sky: { bg: "#E0F2FE", fg: "#0284C7", btn: "linear-gradient(135deg, #0EA5E9, #0284C7)" },
  };
  const palette = tones[tone] || tones.sky;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #1E293B;
      background:
        radial-gradient(900px 520px at 10% -5%, #FFEAD2 0%, transparent 58%),
        radial-gradient(760px 520px at 95% 5%, #DCFCE7 0%, transparent 55%),
        #FFFBF5;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: #FFFFFF;
      border-radius: 28px;
      padding: 36px 28px;
      text-align: center;
      box-shadow: 0 20px 50px -20px rgba(24, 39, 75, 0.14), 0 4px 12px rgba(24, 39, 75, 0.04);
      border: 1px solid rgba(24, 39, 75, 0.06);
    }
    .icon-wrap {
      width: 72px;
      height: 72px;
      margin: 0 auto 20px;
      border-radius: 22px;
      background: ${palette.bg};
      color: ${palette.fg};
      display: grid;
      place-items: center;
      font-size: 32px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    p {
      margin: 0 0 24px;
      color: #64748B;
      font-size: 15px;
      line-height: 1.55;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 15px 20px;
      border-radius: 16px;
      text-decoration: none;
      font-weight: 700;
      font-size: 15px;
      color: #FFFFFF;
      background: ${palette.btn};
      box-shadow: 0 10px 22px -10px rgba(15, 23, 42, 0.35);
      transition: transform 0.15s ease, opacity 0.15s ease;
    }
    .btn:active { transform: scale(0.98); }
  </style>
</head>
<body>
  <main class="card">
    <div class="icon-wrap" aria-hidden="true">${icon}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    ${backUrl ? `<a class="btn" href="${escapeHtml(backUrl)}">${escapeHtml(buttonLabel || "Back to Telegram Bot")}</a>` : ""}
  </main>
</body>
</html>`;
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  const id = sanitizeId(req.query && req.query.id);
  const botUsername = String(process.env.BOT_USERNAME || "").replace(/[^A-Za-z0-9_]/g, "");

  if (!id) {
    return res.status(400).send(
      renderStatusPage({
        icon: "🔗",
        title: "Missing Reward Link",
        message: "This page needs a valid reward ID. Head back to the Mini App to start a fresh boost.",
        botUsername,
        buttonLabel: "Open Telegram Bot",
        tone: "sky",
      })
    );
  }

  let tokenCheck;
  try {
    tokenCheck = await verifyUnlockTokenStatus(id);
  } catch (err) {
    console.error("ad verify error:", err);
    return res.status(503).send(
      renderStatusPage({
        icon: "📡",
        title: "Quick Connection Pause",
        message: "We couldn't double-check your reward just yet. Keep this tab open and refresh in a moment — your link is still safe!",
        botUsername,
        buttonLabel: "Return to Bot",
        tone: "amber",
      })
    );
  }

  if (tokenCheck.status === "claimed") {
    return res.status(200).send(
      renderStatusPage({
        icon: "✓",
        title: "Reward Already Claimed!",
        message: "Awesome news — this +1 credit was already added to your balance. Return to the Mini App for your next boost.",
        botUsername,
        buttonLabel: "Back to Telegram Bot",
        tone: "emerald",
      })
    );
  }

  if (tokenCheck.status === "expired") {
    return res.status(410).send(
      renderStatusPage({
        icon: "⏰",
        title: "This Link Took a Nap",
        message: "No worries at all! Links stay active for 1 hour. Open the Mini App to grab a brand-new +1 credit link.",
        botUsername,
        buttonLabel: "Grab a Fresh Link",
        tone: "amber",
      })
    );
  }

  if (tokenCheck.status !== "valid") {
    return res.status(403).send(
      renderStatusPage({
        icon: "✨",
        title: "Link Not Found",
        message: "We couldn't verify this reward link. Please generate a fresh link inside the Telegram Mini App.",
        botUsername,
        buttonLabel: "Open Telegram Bot",
        tone: "sky",
      })
    );
  }

  const isAdmin = await isAdminUser(tokenCheck.payload.u);
  const ads = getAdsConfig(isAdmin);
  const defaultDuration = Number(process.env.AD_DURATION_SECONDS || 5);
  const adminDuration = Number(process.env.ADMIN_AD_DURATION_SECONDS || 1);
  const duration = Math.max(
    1,
    Math.min(60, isAdmin ? adminDuration : defaultDuration)
  );
  const expiresAt = Number(tokenCheck.payload.e);
  // Security: deep link is strictly built from env BOT_USERNAME + validated token id
  const deepLink = `https://t.me/${botUsername}?start=claim_${id}`;
  const radius = 58;
  const circumference = (2 * Math.PI * radius).toFixed(2);
  const adHeadTag = ads.enabled
    ? `<script src="${escapeHtml(ads.tag_src)}" data-zone="${escapeHtml(ads.zone)}" async data-cfasync="false"></script>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Getting Your +1 Credit Ready</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='18' fill='%2310B981'/%3E%3Cpath d='M32 14l4.8 10.2L48 25.8l-8.1 7.9 1.9 11.1L32 39.6l-9.8 5.2 1.9-11.1-8.1-7.9 11.2-1.6z' fill='%23FEF3C7'/%3E%3C/svg%3E">
  ${adHeadTag}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #FFFBF5;
      --surface: #FFFFFF;
      --ink: #1E293B;
      --muted: #64748B;
      --emerald: #10B981;
      --emerald-dark: #059669;
      --amber: #F59E0B;
      --amber-soft: #FEF3C7;
      --sky-soft: #E0F2FE;
      --sky: #0284C7;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: var(--ink);
      background:
        radial-gradient(920px 560px at 12% -8%, #FFEAD2 0%, transparent 58%),
        radial-gradient(780px 540px at 96% 8%, #DCFCE7 0%, transparent 55%),
        radial-gradient(640px 440px at 50% 108%, #E0F2FE 0%, transparent 55%),
        var(--bg);
    }
    .card {
      width: 100%;
      max-width: 410px;
      background: var(--surface);
      border-radius: 28px;
      padding: 32px 26px 28px;
      text-align: center;
      box-shadow: 0 22px 54px -22px rgba(24, 39, 75, 0.16), 0 4px 14px rgba(24, 39, 75, 0.04);
      border: 1px solid rgba(24, 39, 75, 0.06);
      position: relative;
      overflow: hidden;
    }
    .top-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 24px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.01em;
    }
    .chip-reward {
      background: var(--amber-soft);
      color: #B45309;
    }
    .chip-safe {
      background: #ECFDF5;
      color: #047857;
    }
    .chip-offline {
      background: #FEF3C7;
      color: #B45309;
    }
    .ring-wrap {
      position: relative;
      width: 148px;
      height: 148px;
      margin: 0 auto 20px;
    }
    svg.ring {
      width: 148px;
      height: 148px;
      transform: rotate(-90deg);
    }
    .ring-track {
      fill: none;
      stroke: #F1F5F9;
      stroke-width: 10;
    }
    .ring-progress {
      fill: none;
      stroke: url(#joyGrad);
      stroke-width: 10;
      stroke-linecap: round;
      stroke-dasharray: ${circumference};
      stroke-dashoffset: 0;
      transition: stroke-dashoffset 0.35s linear;
    }
    .ring-center {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .count {
      font-size: 46px;
      font-weight: 800;
      line-height: 1;
      letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
      color: var(--ink);
    }
    .count-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
      margin-top: 4px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 0 0 22px;
      font-size: 14.5px;
      line-height: 1.55;
      color: var(--muted);
      min-height: 44px;
    }
    .actions {
      display: none;
      flex-direction: column;
      gap: 10px;
      margin-top: 4px;
    }
    .actions.visible {
      display: flex;
      animation: riseIn 0.35s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .btn {
      width: 100%;
      border: none;
      border-radius: 16px;
      padding: 15px 18px;
      font-family: inherit;
      font-size: 15.5px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-decoration: none;
      transition: transform 0.14s ease, box-shadow 0.2s ease, opacity 0.2s ease;
    }
    .btn:active { transform: scale(0.98); }
    .btn-primary {
      color: #FFFFFF;
      background: linear-gradient(135deg, #10B981, #059669);
      box-shadow: 0 12px 24px -10px rgba(16, 185, 129, 0.55);
    }
    .btn-secondary {
      color: #334155;
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
    }
    .net-banner {
      display: none;
      margin-top: 16px;
      padding: 12px 14px;
      border-radius: 14px;
      background: #FFFBEB;
      border: 1px solid #FDE68A;
      color: #92400E;
      font-size: 13px;
      line-height: 1.45;
      text-align: left;
    }
    .net-banner.show { display: block; }
    .footer-note {
      margin-top: 18px;
      font-size: 12.5px;
      color: #94A3B8;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .done-icon {
      display: none;
      color: var(--emerald);
    }
    .is-done .count, .is-done .count-label { display: none; }
    .is-done .done-icon {
      display: block;
      animation: pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    @keyframes pop {
      0% { transform: scale(0.4); opacity: 0; }
      100% { transform: scale(1); opacity: 1; }
    }
    @keyframes riseIn {
      0% { opacity: 0; transform: translateY(10px); }
      100% { opacity: 1; transform: translateY(0); }
    }
  </style>
</head>
<body>
  <main class="card" id="card">
    <div class="top-row">
      <span class="chip chip-reward">${isAdmin ? "Admin • Ad-Free" : "+1 Credit Boost"}</span>
      <span class="chip chip-safe" id="netChip">Reward Saved</span>
    </div>

    <div class="ring-wrap">
      <svg class="ring" viewBox="0 0 148 148" aria-hidden="true">
        <defs>
          <linearGradient id="joyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#34D399" />
            <stop offset="55%" stop-color="#10B981" />
            <stop offset="100%" stop-color="#F59E0B" />
          </linearGradient>
        </defs>
        <circle class="ring-track" cx="74" cy="74" r="${radius}" />
        <circle class="ring-progress" id="progressRing" cx="74" cy="74" r="${radius}" />
      </svg>
      <div class="ring-center">
        <span class="count" id="countdown">${duration}</span>
        <span class="count-label" id="countdownLabel">${duration === 1 ? "second" : "seconds"}</span>
        <svg class="done-icon" width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </div>
    </div>

    <h1 id="headline">Getting your reward ready</h1>
    <p class="subtitle" id="subtitle">Hang tight for just a moment — you'll head right back to Telegram to claim +1 credit.</p>

    <div class="actions" id="actions">
      <a class="btn btn-primary" id="claimBtn" href="${escapeHtml(deepLink)}">
        Open Telegram &amp; Claim +1
      </a>
      <button class="btn btn-secondary" id="copyBtn" type="button">
        Copy Saved Claim Link
      </button>
    </div>

    <div class="net-banner" id="netBanner">
      <strong>Connection paused — no worries!</strong> Your reward link is safely saved on this device. Tap <em>Copy Saved Claim Link</em> or wait for signal to return to claim your +1 credit.
    </div>

    <div class="footer-note">
      <span id="expiryNote">Saved &amp; valid for 1 hour</span>
    </div>
    ${ads.enabled ? `<div class="footer-note" style="margin-top:8px;font-size:11.5px;color:#B45309;"><span>Sponsored • Keeps Daily Boost free for everyone</span></div>` : ""}
  </main>

  <script>
    (function () {
      const UNLOCK_ID = ${JSON.stringify(id)};
      const DEEP_LINK = ${JSON.stringify(deepLink)};
      const DURATION = ${duration};
      const EXPIRES_AT = ${expiresAt};
      const CIRCUMFERENCE = ${Number(circumference)};
      const IS_ADMIN = ${JSON.stringify(isAdmin)};
      const ADS_CONFIG = ${JSON.stringify(ads)};
      const STORAGE_KEY = "earn_ad_progress_" + UNLOCK_ID;

      // Register ad service worker ONLY for non-admins; actively remove it for admins
      if ("serviceWorker" in navigator) {
        if (IS_ADMIN || !ADS_CONFIG.enabled) {
          navigator.serviceWorker.getRegistrations().then((regs) => {
            regs.forEach((r) => {
              const sw = r.active || r.waiting || r.installing;
              if (sw && sw.scriptURL && sw.scriptURL.includes("sw.js")) {
                r.unregister().catch(() => {});
              }
            });
          }).catch(() => {});
        } else if (ADS_CONFIG.sw_path) {
          window.addEventListener("load", () => {
            navigator.serviceWorker.register(ADS_CONFIG.sw_path, { scope: "/" }).catch(() => {});
          });
        }
      }

      const card = document.getElementById("card");
      const ring = document.getElementById("progressRing");
      const cdEl = document.getElementById("countdown");
      const cdLabel = document.getElementById("countdownLabel");
      const headline = document.getElementById("headline");
      const subtitle = document.getElementById("subtitle");
      const actions = document.getElementById("actions");
      const copyBtn = document.getElementById("copyBtn");
      const netBanner = document.getElementById("netBanner");
      const netChip = document.getElementById("netChip");
      const expiryNote = document.getElementById("expiryNote");

      const cheerMessages = [
        "Hang tight — good things are loading!",
        "Almost there, your boost is warming up!",
        "Just a second left — ready to shine!",
      ];

      // Persist countdown start so a refresh or brief drop never restarts from 0
      let startedAt = Date.now();
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        if (saved && saved.startedAt && Date.now() - saved.startedAt < 3600 * 1000) {
          startedAt = Number(saved.startedAt);
        } else {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ startedAt, deepLink: DEEP_LINK, expiresAt: EXPIRES_AT })
          );
        }
      } catch (e) {}

      let finished = false;
      let redirected = false;

      function updateNetworkUI() {
        const online = navigator.onLine !== false;
        netBanner.classList.toggle("show", !online);
        netChip.textContent = online ? "Reward Saved" : "Saved Offline";
        netChip.className = "chip " + (online ? "chip-safe" : "chip-offline");
      }

      function updateExpiry() {
        const secsLeft = Math.max(0, EXPIRES_AT - Math.floor(Date.now() / 1000));
        if (secsLeft <= 0) {
          expiryNote.textContent = "This link has expired — open the Mini App for a new one";
          return;
        }
        const mins = Math.ceil(secsLeft / 60);
        expiryNote.textContent = "Safely saved • Valid for " + mins + " min";
      }

      function completeReward() {
        if (finished) return;
        finished = true;
        card.classList.add("is-done");
        ring.style.strokeDashoffset = "0";
        headline.textContent = "Your +1 credit is ready!";
        actions.classList.add("visible");

        if (navigator.onLine !== false) {
          subtitle.textContent = "Redirecting you to Telegram now. Tap the button below if it doesn't open automatically.";
          if (!redirected) {
            redirected = true;
            setTimeout(() => {
              window.location.href = DEEP_LINK;
            }, 350);
          }
        } else {
          subtitle.textContent = "You're offline right now, but your reward is safe! Open Telegram once your connection is back.";
        }
      }

      function tick() {
        const elapsed = (Date.now() - startedAt) / 1000;
        const remaining = Math.max(0, DURATION - elapsed);
        const progress = Math.min(1, elapsed / DURATION);
        ring.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - progress));

        const whole = Math.ceil(remaining);
        cdEl.textContent = String(whole);
        cdLabel.textContent = whole === 1 ? "second" : "seconds";

        if (remaining > 0) {
          const msgIndex = Math.min(
            cheerMessages.length - 1,
            Math.floor(progress * cheerMessages.length)
          );
          subtitle.textContent = cheerMessages[msgIndex];
          setTimeout(tick, 180);
        } else {
          completeReward();
        }
      }

      copyBtn.addEventListener("click", async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(DEEP_LINK);
          } else {
            const ta = document.createElement("textarea");
            ta.value = DEEP_LINK;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
          }
          copyBtn.textContent = "Link Copied! Safe to Paste";
          setTimeout(() => { copyBtn.textContent = "Copy Saved Claim Link"; }, 2400);
        } catch (e) {
          copyBtn.textContent = "Hold button above to copy";
        }
      });

      window.addEventListener("online", () => {
        updateNetworkUI();
        if (finished && !redirected) {
          redirected = true;
          subtitle.textContent = "You're back online! Opening Telegram to claim your +1 credit...";
          setTimeout(() => { window.location.href = DEEP_LINK; }, 500);
        }
      });
      window.addEventListener("offline", updateNetworkUI);

      updateNetworkUI();
      updateExpiry();
      setInterval(updateExpiry, 15000);
      tick();
    })();
  </script>
</body>
</html>`;

  return res.status(200).send(html);
}
