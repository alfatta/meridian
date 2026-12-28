// Meridian dashboard: read-only web view of the bot, separate from the daemon.
// It reads local state files, streams changes over Server-Sent Events, and
// serves the built React app. Nothing here can submit transactions or edit
// state, so a dashboard failure cannot affect trading.
//
//   DASHBOARD_PASSWORD   required, >= 8 chars
//   DASHBOARD_HOST       default 127.0.0.1 (put a TLS proxy in front for remote access)
//   DASHBOARD_PORT       default 8787
//   DASHBOARD_TRUST_PROXY=true   use CF-Connecting-IP / X-Forwarded-For / -Proto from a local reverse proxy
//   DASHBOARD_STATE_DIR / MERIDIAN_STATE_DIR   where the bot's state lives

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAuth, readCookie, sessionCookie, COOKIE } from "./auth.js";
import { buildSnapshot, FILES, todayLogFile, parseLogLine, tailLines } from "./snapshot.js";

// Containers pass DASHBOARD_PASSWORD directly; only fall back to the bot's .env
// (which also holds wallet secrets) when running from a plain checkout.
if (!process.env.DASHBOARD_PASSWORD) await import("../envcrypt.js");

const HOST = process.env.DASHBOARD_HOST || "127.0.0.1";
const PORT = Number(process.env.DASHBOARD_PORT || 8787);
const TRUST_PROXY = process.env.DASHBOARD_TRUST_PROXY === "true";
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), "web", "dist");
const POLL_MS = 1000;

const auth = createAuth(process.env.DASHBOARD_PASSWORD);
const clients = new Set();

const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

// Behind Cloudflare + Caddy the real client is in CF-Connecting-IP; X-Forwarded-For
// is the fallback for a plain reverse proxy.
const clientId = req => (TRUST_PROXY && (req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]?.split(",")[0].trim())) || req.socket.remoteAddress || "unknown";
const isSecure = req => req.socket.encrypted || (TRUST_PROXY && req.headers["x-forwarded-proto"] === "https");
const authed = req => auth.verify(readCookie(req.headers.cookie, COOKIE));

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...headers });
  res.end(payload);
}

function readBody(req, limit = 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", c => {
      size += c.length;
      if (size > limit) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// ─── Realtime: poll file mtimes, push snapshots and new log lines ────────────

let lastSignature = "";
let snapshot = null;
let logState = { file: null, offset: 0 };

function signature() {
  return Object.values(FILES).map(f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join(":");
}

function broadcast(event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(frame);
}

function refreshSnapshot(force = false) {
  const sig = signature();
  // Re-read at least every 10s so daemon liveness and heartbeat age stay fresh.
  if (!force && sig === lastSignature && snapshot && Date.now() - snapshot.generatedAt < 10_000) return false;
  lastSignature = sig;
  snapshot = buildSnapshot();
  return true;
}

function readNewLogLines() {
  const file = todayLogFile();
  if (logState.file !== file) logState = { file, offset: fs.existsSync(file) ? fs.statSync(file).size : 0 };
  if (!fs.existsSync(file)) return [];
  const size = fs.statSync(file).size;
  if (size < logState.offset) logState.offset = 0; // rotated or truncated
  if (size === logState.offset) return [];
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(size - logState.offset);
    fs.readSync(fd, buf, 0, buf.length, logState.offset);
    const text = buf.toString("utf8");
    const complete = text.lastIndexOf("\n") + 1; // keep a partial last line for next poll
    logState.offset += Buffer.byteLength(text.slice(0, complete));
    return text.slice(0, complete).split("\n").filter(Boolean).map(parseLogLine);
  } finally {
    fs.closeSync(fd);
  }
}

setInterval(() => {
  if (clients.size === 0) return;
  try {
    if (refreshSnapshot()) broadcast("snapshot", snapshot);
    const lines = readNewLogLines();
    if (lines.length) broadcast("logs", lines);
  } catch (e) {
    broadcast("error", { message: e.message });
  }
}, POLL_MS).unref();

setInterval(() => { for (const res of clients) res.write(": keepalive\n\n"); }, 20_000).unref();

// ─── Routes ──────────────────────────────────────────────────────────────────

async function handleApi(req, res, url) {
  if (url.pathname === "/api/session" && req.method === "GET") return send(res, 200, { authenticated: authed(req) });

  if (url.pathname === "/api/login" && req.method === "POST") {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return send(res, 415, { error: "JSON required" });
    let password;
    try { ({ password } = JSON.parse(await readBody(req))); } catch { return send(res, 400, { error: "Invalid request" }); }
    const result = auth.login(clientId(req), password);
    if (!result.ok) {
      return send(res, result.retryAfterSec ? 429 : 401, { error: result.retryAfterSec ? `Too many attempts. Try again in ${Math.ceil(result.retryAfterSec / 60)} min.` : "Wrong password" },
        result.retryAfterSec ? { "Retry-After": String(result.retryAfterSec) } : {});
    }
    const { token, maxAgeSec } = auth.issue();
    return send(res, 200, { authenticated: true }, { "Set-Cookie": sessionCookie(token, maxAgeSec, isSecure(req)) });
  }

  if (url.pathname === "/api/logout" && req.method === "POST") {
    return send(res, 200, { authenticated: false }, { "Set-Cookie": sessionCookie("", 0, isSecure(req)) });
  }

  if (!authed(req)) return send(res, 401, { error: "Unauthorized" });

  if (url.pathname === "/api/snapshot" && req.method === "GET") {
    refreshSnapshot(true);
    return send(res, 200, snapshot);
  }

  if (url.pathname === "/api/stream" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no", ...SECURITY_HEADERS });
    refreshSnapshot(true);
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    res.write(`event: logs\ndata: ${JSON.stringify(tailLines(todayLogFile(), 300).map(parseLogLine))}\n\n`);
    if (clients.size === 0) readNewLogLines(); // start tailing from now
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  return send(res, 404, { error: "Not found" });
}

function serveStatic(req, res, url) {
  if (!fs.existsSync(DIST)) {
    return send(res, 503, "Dashboard UI is not built. Run: npm run dashboard:build", { "Content-Type": "text/plain; charset=utf-8" });
  }
  const requested = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  const inside = requested.startsWith(DIST + path.sep);
  const file = inside && fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : path.join(DIST, "index.html");
  const ext = path.extname(file);
  res.writeHead(200, {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Cache-Control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
    ...SECURITY_HEADERS,
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url).catch(e => send(res, 500, { error: e.message }));
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Method not allowed" });
  serveStatic(req, res, url);
});

server.listen(PORT, HOST, () => {
  console.log(`Meridian dashboard on http://${HOST}:${PORT} (read-only)`);
  if (HOST !== "127.0.0.1" && HOST !== "localhost") console.log("Warning: listening beyond localhost — use HTTPS via a reverse proxy.");
});
