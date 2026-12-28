// Read-only view of the bot's local state for the dashboard. Reads the same
// files the daemon writes and never modifies them. Missing files read as
// "not available yet"; unreadable files are reported, never treated as empty.

import fs from "node:fs";
import path from "node:path";
import { repoPath } from "../repo-root.js";
import { computeEdge } from "../performance.js";

// DASHBOARD_STATE_DIR points at another checkout's state; otherwise the bot's
// state root (MERIDIAN_STATE_DIR or this repo).
const stateDir = process.env.DASHBOARD_STATE_DIR;
const statePath = name => (stateDir ? path.join(path.resolve(stateDir), name) : repoPath(name));

export const FILES = {
  userConfig: statePath("user-config.json"),
  monitor: statePath("wallet-monitor-state.json"),
  paper: statePath("paper-positions.json"),
  wallets: statePath("smart-wallets.json"),
  lessons: statePath("lessons.json"),
  lock: statePath("standalone.lock"),
};
export const LOG_DIR = statePath("logs");

// Only non-secret, user-facing settings leave the server.
const SETTING_KEYS = [
  "shadowMode", "paperTrading", "paperBalanceSol", "walletThreshold", "walletWindowSec",
  "maxPositions", "deployAmountSol", "maxDeployAmount", "positionSizePct", "strategy",
  "minBinsBelow", "maxBinsBelow", "stopLossPct", "takeProfitPct", "trailingTakeProfit",
  "trailingTriggerPct", "trailingDropPct", "outOfRangeWaitMinutes", "minFeePerTvl24h",
  "stopLossCooldownHours", "maxPositionAgeMinutes", "maxPositionAgePnlPct",
];

export function readJson(file) {
  if (!fs.existsSync(file)) return { status: "missing", data: null };
  try {
    return { status: "ok", data: JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch (e) {
    return { status: "error", data: null, error: e.message };
  }
}

export function todayLogFile(now = new Date()) {
  return path.join(LOG_DIR, `agent-${now.toISOString().slice(0, 10)}.log`);
}

// API keys can appear inside logged RPC URLs; never forward them.
export function redact(line) {
  return line
    .replace(/((?:api[-_]?key|apikey|token|secret)=)[^&\s"')]+/gi, "$1***")
    .replace(/(https?:\/\/[^\s/]+\/(?:v\d+\/)?)[A-Za-z0-9_-]{24,}/g, "$1***");
}

export function parseLogLine(line) {
  const m = line.match(/^\[([^\]]+)\] \[([^\]]+)\] (.*)$/);
  if (!m) return { at: null, category: "raw", message: redact(line) };
  return { at: m[1], category: m[2].toLowerCase(), message: redact(m[3]) };
}

export function tailLines(file, maxLines = 300, maxBytes = 256 * 1024) {
  if (!fs.existsSync(file)) return [];
  const { size } = fs.statSync(file);
  const start = Math.max(0, size - maxBytes);
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n").filter(Boolean);
    if (start > 0) lines.shift(); // first line may be partial
    return lines.slice(-maxLines);
  } finally {
    fs.closeSync(fd);
  }
}

// The daemon logs a heartbeat every minute. A fresh heartbeat is the liveness
// signal; the lock-file pid only helps when both run in the same process space
// (in separate containers the pid is not visible).
const HEARTBEAT_FRESH_MS = 3 * 60_000;
function daemonStatus(lockFile, logLines, now) {
  let pid = null, pidAlive = false;
  if (fs.existsSync(lockFile)) {
    pid = Number(fs.readFileSync(lockFile, "utf8").trim()) || null;
    try { if (pid) { process.kill(pid, 0); pidAlive = true; } } catch { pidAlive = false; }
  }
  const heartbeat = [...logLines].reverse().map(parseLogLine).find(l => l.category === "heartbeat");
  const fresh = heartbeat?.at ? now.getTime() - Date.parse(heartbeat.at) < HEARTBEAT_FRESH_MS : false;
  return { running: pidAlive || fresh, pid, lastHeartbeatAt: heartbeat?.at ?? null, lastHeartbeat: heartbeat?.message ?? null };
}

function settingsView(raw) {
  const out = {};
  for (const key of SETTING_KEYS) if (raw && key in raw) out[key] = raw[key];
  out.shadowMode = raw?.shadowMode !== false;
  out.paperTrading = raw?.paperTrading !== false;
  return out;
}

export function walletStats(closed) {
  const byWallet = new Map();
  for (const trade of closed) {
    for (const wallet of new Set(trade.wallets ?? [])) {
      if (!byWallet.has(wallet)) byWallet.set(wallet, []);
      byWallet.get(wallet).push(trade);
    }
  }
  return Object.fromEntries([...byWallet].map(([wallet, trades]) => [wallet, {
    trades: trades.length,
    pnl_sol: round(trades.reduce((s, t) => s + (t.pnl_sol ?? 0), 0), 6),
    edge: computeEdge(trades),
  }]));
}

export function equityCurve(closed, startSol) {
  let balance = startSol;
  return [...closed]
    .sort((a, b) => a.closed_at - b.closed_at)
    .map(t => {
      balance += t.pnl_sol ?? 0;
      return { at: t.closed_at, balance: round(balance, 6), pnl_pct: t.pnl_pct, pair: t.pair };
    });
}

function paperView(file, settings) {
  const r = readJson(file);
  const start = Number(settings.paperBalanceSol ?? 5);
  // No file yet = no paper trade has opened: the book is the starting balance.
  // An unreadable file is different and stays unknown.
  const fresh = r.status === "missing" ? { realized_sol: 0, locked_sol: 0, available_sol: start, equity_sol: start } : null;
  if (r.status !== "ok") return { status: r.status, error: r.error ?? null, start_sol: start, open: [], closed: [], edge: null, balance: fresh, equity: [], wallets: {} };
  const open = Object.values(r.data.open ?? {});
  const closed = Array.isArray(r.data.closed) ? r.data.closed : [];
  const realized = closed.reduce((s, t) => s + (t.pnl_sol ?? 0), 0);
  const locked = open.reduce((s, o) => s + (o.amount_sol ?? 0), 0);
  return {
    status: "ok",
    start_sol: start,
    balance: { realized_sol: round(realized, 6), locked_sol: round(locked, 6), available_sol: round(start + realized - locked, 6), equity_sol: round(start + realized + open.reduce((s, o) => s + ((o.last?.net_sol ?? o.amount_sol) - o.amount_sol), 0), 6) },
    edge: computeEdge(closed),
    open: open.map(o => ({
      id: o.id, pair: o.pair, mint: o.mint, pool: o.pool, opened_at: o.opened_at, amount_sol: o.amount_sol,
      shape: o.shape, bins_below: o.bins_below, entry_price: o.entry_price, wallets: o.wallets ?? [],
      price: o.last?.price ?? null, pnl_pct: o.last?.pnl_pct ?? null, net_sol: o.last?.net_sol ?? null,
      in_range: o.last?.in_range ?? null, active_bin: o.last?.active_bin ?? null,
      peak_pnl_pct: o.peak_pnl_pct ?? 0, trailing_active: !!o.trailing_active, fees_sol: o.fees_sol ?? 0,
      marked_at: o.last?.at ?? null,
    })),
    closed: [...closed].sort((a, b) => b.closed_at - a.closed_at).slice(0, 500),
    equity: equityCurve(closed, start),
    wallets: walletStats(closed),
  };
}

function signalsView(file) {
  const r = readJson(file);
  if (r.status !== "ok") return { status: r.status, error: r.error ?? null, signals: [], attempts: [], monitored: 0 };
  const signals = Object.values(r.data.signals ?? {})
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 200)
    .map(s => ({
      mint: s.mint, createdAt: s.createdAt, deadline: s.deadline, done: !!s.done, reason: s.reason ?? null,
      closedAt: s.closedAt ?? null, wallets: (s.events ?? []).map(e => e.wallet),
      depositSol: round((s.events ?? []).reduce((sum, e) => sum + (e.depositSol ?? 0), 0), 4),
    }));
  const attempts = Object.values(r.data.attempts ?? {})
    .sort((a, b) => b.at - a.at)
    .map(a => ({ mint: a.mint, at: a.at, pool: a.pool, status: a.status, failures: a.failures ?? 0, amountSol: a.amountSol ?? null, paper: a.paper ?? null, wallets: a.wallets ?? [] }));
  return { status: "ok", signals, attempts, monitored: Object.keys(r.data.wallets ?? {}).length, pending: Object.keys(r.data.pending ?? {}).length };
}

function liveView(file) {
  const r = readJson(file);
  const rows = r.status === "ok" && Array.isArray(r.data.performance) ? r.data.performance : [];
  return {
    status: r.status,
    edge: computeEdge(rows),
    recent: [...rows].reverse().slice(0, 200).map(p => ({
      pool_name: p.pool_name, pnl_pct: p.pnl_pct, pnl_usd: p.pnl_usd, close_reason: p.close_reason,
      minutes_held: p.minutes_held, recorded_at: p.recorded_at,
    })),
  };
}

export function buildSnapshot(files = FILES, now = new Date()) {
  const cfg = readJson(files.userConfig);
  const settings = settingsView(cfg.data);
  const logLines = tailLines(todayLogFile(now), 400);
  const wallets = readJson(files.wallets);
  const paper = paperView(files.paper, settings);
  return {
    generatedAt: now.getTime(),
    configStatus: cfg.status,
    settings,
    daemon: daemonStatus(files.lock, logLines, now),
    paper,
    signals: signalsView(files.monitor),
    live: liveView(files.lessons),
    watchlist: (wallets.data?.wallets ?? []).map(w => ({
      name: w.name, address: w.address, category: w.category ?? null, addedAt: w.addedAt ?? w.added_at ?? null,
      stats: paper.wallets?.[w.address] ?? null,
    })),
  };
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
