# Daily Boost — Telegram Mini App (Vercel)

A bright, positive, offline-resilient Telegram Mini App backed by **Vercel Serverless Functions**, **Firebase Realtime Database**, and **zero-dependency Fernet encryption** (100% compatible with Python's `cryptography.fernet`).

## What's Improved
- **Positive, sunlit UI**: Warm cream & emerald/amber morning palette, personalized greetings, animated credit counter, 5-step milestone bar, streak badge, recent rewards feed, and celebratory confetti + haptics.
- **Offline & Internet-Issue Protection**:
  - Instant dual-layer score persistence in **`localStorage`** + **`Telegram.WebApp.CloudStorage`**.
  - Zero blank flashes on launch — displays your saved score immediately, then silently syncs.
  - **Idempotent unlock requests** (`request_id`) so retrying after a flaky connection never duplicates tokens.
  - **Recoverable pending rewards**: If internet drops after opening a link, a *Saved Reward Waiting* card lets the user re-open or copy their claim link until claimed or expired.
  - **Offline queue & auto-retry**: Tapping Unlock while offline saves the boost and automatically resumes when connectivity returns, with exponential backoff on sync retries.
  - **Resilient Ad Page (`/api/ad?id=...`)**: SVG countdown ring saves progress in `localStorage`, detects offline drops, shows a *Copy Saved Claim Link* fallback, and redirects cleanly once back online.
- **Admin-Gated Ads & Service Worker**:
  - Integrates the Monetag/quge5 tag (`https://quge5.com/88/tag.min.js`, `data-zone="327593"`) and root service worker (`public/sw.js` served at `/sw.js`).
  - Loads ads strictly **after** server verification confirms the user is not an admin — refreshes safely on load, tab return, unlock click, and optional *Show Ad* sponsor card.
  - **Admins see zero ads**: set `ADMIN_IDS` in Vercel env (comma-separated Telegram user IDs) OR mark users via Firebase (`admins/<uid>: true`, `users/<uid>/is_admin: true`, or `users/<uid>/role: "admin"`). Admins never receive ad scripts, see an **Admin • Ad-Free** badge, get a 1s countdown, and any previously registered `/sw.js` is automatically unregistered.
- **Forced Chrome Handoff (`POST /api/session`)**:
  - When opened inside Telegram WebView, captures and HMAC-verifies the user's Telegram ID via `POST /api/session`, mints a signed Fernet session token (default 7 days via `BROWSER_SESSION_TTL_SECONDS`), and automatically launches Chrome (`intent://` on Android + `tg.openLink` external browser fallback + Copy Link).
  - In Chrome, the app saves the session token locally, strips `?session=` from the address bar, and runs everything natively in Chrome (full `quge5` ads + `/sw.js` push service worker for non-admins; zero ads for admins).
- **Zero npm dependencies**: Uses Node's built-in `crypto` for timing-safe Fernet & Telegram `initData` HMAC verification.

## Structure
```text
vercel-miniapp/
├── package.json
├── vercel.json
├── .env.example
├── api/
│   ├── _lib/
│   │   ├── fernet.js     # Python cryptography.fernet compatible (padded URL-safe base64)
│   │   ├── firebase.js   # Shared RTDB REST helpers, streak calc, admin & ad config
│   │   └── telegram.js   # Timing-safe initData + signed Chrome session token verification
│   ├── session.js        # POST /api/session (Telegram WebView → Chrome handoff)
│   ├── status.js         # POST /api/status (accepts initData OR Chrome sessionToken)
│   ├── unlock.js         # POST /api/unlock (accepts initData OR Chrome sessionToken)
│   ├── health.js         # GET  /api/health (non-secret deployment diagnostics)
│   └── ad.js             # GET  /api/ad?id=... (and /u/:id via vercel.json rewrite)
└── public/
    ├── index.html        # Launcher inside Telegram + full app in Chrome
    └── sw.js             # Ad network service worker (registered in Chrome for non-admins only)
```

## Deploy to Vercel
1. Push this folder to GitHub:
   ```bash
   git init && git add . && git commit -m "init"
   gh repo create otp-miniapp --public --source=. --push
   ```
2. Import on [vercel.com/new](https://vercel.com/new) (Framework Preset: **Other**).
3. Add the environment variables from `.env.example` in **Vercel → Settings → Environment Variables**:
   - `BOT_TOKEN` (rotate any exposed token via `@BotFather` first)
   - `BOT_USERNAME` (without `@`)
   - `BOT_FIREBASE_URL` (e.g. `https://your-project-default-rtdb.firebaseio.com`)
   - `MINIAPP_SECRET` (exact Fernet key printed by your Python bot startup log)
   - `BROWSER_SESSION_TTL_SECONDS` (default `604800` = 7 days)
   - `ADMIN_IDS` (comma-separated Telegram user IDs who should get zero ads)
   - `AD_DURATION_SECONDS` (default `5`), `ADMIN_AD_DURATION_SECONDS` (default `1`)
   - `UNLOCK_TTL_SECONDS` (default `3600`), `MAX_CREDITS_PER_DAY` (default `5`)
   - `ADS_ENABLED` (`true`), `AD_TAG_SRC`, `AD_ZONE` (`327593`), `AD_SW_PATH` (`/sw.js`), `AD_REFRESH_SECONDS` (`30`)
4. Redeploy after adding environment variables.
5. Configure the Mini App URL in your bot and `@BotFather` Menu Button.

## Local Test & Preview
```bash
npm test   # Verifies Node↔Python Fernet round-trip, HMAC auth, token lifecycle & API endpoints
npm run dev # Starts local preview at http://localhost:3000 (with mock /api/ad preview)
```
