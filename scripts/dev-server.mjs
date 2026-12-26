// scripts/dev-server.mjs
// Lightweight local preview server serving public/index.html and mocked /api/ad for visual QA

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateFernetKey, fernetEncrypt } from "../api/_lib/fernet.js";
import adHandler from "../api/ad.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const port = Number(process.env.PORT || 3456);

const key = generateFernetKey();
process.env.BOT_USERNAME = "DailyBoostBot";
process.env.BOT_FIREBASE_URL = "https://mock-rtdb.firebaseio.com";
process.env.MINIAPP_SECRET = key;
process.env.AD_DURATION_SECONDS = "5";

const demoId = "demoBoost123";
const now = Math.floor(Date.now() / 1000);
const demoToken = fernetEncrypt(
  JSON.stringify({ u: 1001, i: now, e: now + 3600, n: "abcd1234" }),
  key
);

global.fetch = async (url) => {
  const pathname = new URL(url).pathname;
  if (pathname === `/unlock_tokens/${demoId}.json`) {
    return new Response(JSON.stringify({ data: demoToken, created_at: now }), { status: 200 });
  }
  return new Response("null", { status: 200 });
};

function wrapRes(nodeRes) {
  return {
    statusCode: 200,
    setHeader: (k, v) => nodeRes.setHeader(k, v),
    status(code) { this.statusCode = code; nodeRes.statusCode = code; return this; },
    json(obj) {
      nodeRes.setHeader("Content-Type", "application/json; charset=utf-8");
      nodeRes.end(JSON.stringify(obj));
    },
    send(str) { nodeRes.end(str); },
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${port}`);
  if (url.pathname === "/api/ad" || url.pathname.startsWith("/u/")) {
    const id = url.pathname.startsWith("/u/")
      ? url.pathname.slice(3)
      : url.searchParams.get("id") || demoId;
    await adHandler({ query: { id } }, wrapRes(res));
    return;
  }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    const html = fs.readFileSync(path.join(rootDir, "public/index.html"), "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});

server.listen(port, () => {
  console.log(`Preview server running at http://localhost:${port}`);
  console.log(`Ad page preview:        http://localhost:${port}/api/ad?id=${demoId}`);
});
