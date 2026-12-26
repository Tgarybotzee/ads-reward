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
│   │   ├── firebase.js   # Shared RTDB REST helpers, streak calc, idempotent unlock tokens
│   │   └── telegram.js   # Timing-safe initData HMAC verification + ID sanitization
│   ├── status.js         # POST /api/status
│   ├── unlock.js         # POST /api/unlock
│   └── ad.js             # GET  /api/ad?id=... (and /u/:id via vercel.json rewrite)
└── public/
    └── index.html        # Mini App UI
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
   - `AD_DURATION_SECONDS` (default `5`)
   - `UNLOCK_TTL_SECONDS` (default `3600`)
   - `MAX_CREDITS_PER_DAY` (default `5`)
4. Redeploy after adding environment variables.
5. Configure the Mini App URL in your bot and `@BotFather` Menu Button.

## Local Test & Preview
```bash
npm test   # Verifies Node↔Python Fernet round-trip, HMAC auth, token lifecycle & API endpoints
npm run dev # Starts local preview at http://localhost:3000 (with mock /api/ad preview)
```
