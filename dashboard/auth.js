// Single-password gate: a signed, expiring session cookie after a correct
// password, with a per-client lockout after repeated failures.

import crypto from "node:crypto";

export const COOKIE = "meridian_session";
const SESSION_MS = 7 * 24 * 3600_000;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60_000;

const sha256 = value => crypto.createHash("sha256").update(String(value)).digest();

export function createAuth(password, { secret = crypto.randomBytes(32), now = () => Date.now() } = {}) {
  if (!password || String(password).length < 8) {
    throw new Error("Set DASHBOARD_PASSWORD (at least 8 characters) in .env to start the dashboard");
  }
  const expected = sha256(password);
  const failures = new Map(); // client -> { count, until }

  const sign = exp => crypto.createHmac("sha256", secret).update(String(exp)).digest("base64url");

  function issue() {
    const exp = now() + SESSION_MS;
    return { token: `${exp}.${sign(exp)}`, maxAgeSec: SESSION_MS / 1000 };
  }

  function verify(token) {
    if (typeof token !== "string") return false;
    const [exp, mac] = token.split(".");
    if (!exp || !mac || !(Number(exp) > now())) return false;
    const a = Buffer.from(mac), b = Buffer.from(sign(exp));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /** Returns { ok } or { ok: false, retryAfterSec } when locked out. */
  function login(client, attempt) {
    const state = failures.get(client);
    if (state?.until && state.until > now()) return { ok: false, retryAfterSec: Math.ceil((state.until - now()) / 1000) };
    if (crypto.timingSafeEqual(sha256(attempt ?? ""), expected)) {
      failures.delete(client);
      return { ok: true };
    }
    const count = (state?.until && state.until <= now() ? 0 : state?.count ?? 0) + 1;
    failures.set(client, { count, until: count >= MAX_FAILURES ? now() + LOCKOUT_MS : null });
    return { ok: false, retryAfterSec: count >= MAX_FAILURES ? LOCKOUT_MS / 1000 : 0 };
  }

  return { issue, verify, login };
}

export function readCookie(header, name = COOKIE) {
  for (const part of String(header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionCookie(token, maxAgeSec, secure) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}
