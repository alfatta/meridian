// Paper trading for shadow mode: every shadow proposal opens a simulated
// position that is marked against live Meteora pool data and closed by the
// same deterministic exit rules as live positions. Results live in their own
// file and never touch live performance records, pool memory, or cooldowns.
//
// Model (single-sided SOL below the entry price, like live deploys):
// - SOL is split over `binsBelow` bins under the entry price P0; bin i sits at
//   P0 * (1 + binStep/1e4)^-i and gets a weight from the strategy shape.
// - A bin whose price is at or above the current price has been crossed: its
//   SOL was bought into tokens at the bin price and is now worth tokens * P.
//   Bins below the current price still hold SOL. This is path-independent and
//   mirrors how DLMM bins convert as the active bin moves.
// - Fees accrue only while in range: pool fees for the interval times our
//   share of the active bin, times a conservative haircut.
// - Costs: fixed per-transaction SOL cost on open and close, plus a swap cost
//   on the token side at close. Position rent is refunded on close, so it is
//   not counted.
// These are estimates, not fills: no price impact on entry, no partial bins.

import fs from "node:fs";
import { config, computeDeployAmount } from "../config.js";
import { log } from "../logger.js";
import { repoPath } from "../repo-root.js";
import { getDeterministicCloseRule } from "../exit-rules.js";
import { computeEdge } from "../performance.js";

const FILE = repoPath("paper-positions.json");
const TIMEFRAME_MINUTES = { "5m": 5, "30m": 30, "1h": 60, "2h": 120, "4h": 240, "12h": 720, "24h": 1440 };

export function paperActive() {
  return !!(config.standalone.shadow && config.paper.enabled);
}

// ─── Persistence ─────────────────────────────────────────────────────────────

export function loadPaper(file = FILE) {
  try {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      return { open: data.open ?? {}, closed: Array.isArray(data.closed) ? data.closed : [] };
    }
  } catch (e) {
    // Unreadable paper state must not be mistaken for an empty book.
    throw new Error(`paper-positions.json is unreadable: ${e.message}`);
  }
  return { open: {}, closed: [] };
}

function savePaper(data, file = FILE) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// ─── Pure model ──────────────────────────────────────────────────────────────

export function binWeights(n, shape) {
  const w = [];
  for (let i = 1; i <= n; i++) {
    if (shape === "bid_ask") w.push(i);           // more SOL further below
    else if (shape === "curve") w.push(n + 1 - i); // more SOL near the entry
    else w.push(1);                                // spot: uniform
  }
  const total = w.reduce((s, x) => s + x, 0);
  return w.map(x => x / total);
}

export function buildBins({ amountSol, entryPrice, binStep, binsBelow, shape }) {
  const step = 1 + binStep / 10_000;
  return binWeights(binsBelow, shape).map((weight, idx) => ({
    id: -(idx + 1),
    price: entryPrice * Math.pow(step, -(idx + 1)),
    sol: amountSol * weight,
  }));
}

/** Value of the position in SOL at `price`, plus composition. */
export function valueAt(bins, price) {
  let solSide = 0, tokens = 0;
  for (const b of bins) {
    if (b.price >= price) tokens += b.sol / b.price; // crossed: bought at bin price
    else solSide += b.sol;
  }
  return { solSide, tokens, tokenValueSol: tokens * price, valueSol: solSide + tokens * price };
}

export function activeBinId(entryPrice, price, binStep) {
  return Math.round(Math.log(price / entryPrice) / Math.log(1 + binStep / 10_000));
}

export function openPaperPosition({ id, mint, pool, amountSol, binsBelow, shape, wallets, now = Date.now(), p = config.paper }) {
  const entryPrice = Number(pool.pool_price);
  const binStep = Number(pool.dlmm_params?.bin_step);
  if (!(entryPrice > 0) || !(binStep > 0) || !(amountSol > 0) || !(binsBelow > 0)) {
    throw new Error("paper open needs pool price, bin step, amount and range");
  }
  return {
    id, mint,
    pool: pool.pool_address,
    pair: pool.name ?? pool.pool_address.slice(0, 8),
    opened_at: now,
    last_mark_at: now,
    amount_sol: amountSol,
    entry_price: entryPrice,
    bin_step: binStep,
    bins_below: binsBelow,
    shape,
    bins: buildBins({ amountSol, entryPrice, binStep, binsBelow, shape }),
    wallets: wallets ?? [],
    fees_sol: 0,
    costs_sol: p.txCostSol,
    peak_pnl_pct: 0,
    trailing_active: false,
    out_of_range_since: null,
    last: null,
  };
}

/**
 * Advance one paper position to `now` using a fresh pool read. Mutates and
 * returns { exit } where exit is { reason } when the position should close.
 */
export function markPaperPosition(pos, pool, { now = Date.now(), mgmt = config.management, p = config.paper, timeframe = config.screening.timeframe } = {}) {
  const price = Number(pool.pool_price);
  if (!(price > 0)) return { exit: null, skipped: "price unavailable" };
  const solUsd = Number(pool.token_y?.price);
  const activeTvl = Number(pool.active_tvl);
  const poolFeeUsd = Number(pool.fee);

  const active = activeBinId(pos.entry_price, price, pos.bin_step);
  const lower = -pos.bins_below, upper = 0;
  const inRange = active >= lower && active <= upper;

  // Fee accrual for the elapsed interval, in range only.
  const dtMin = Math.max(0, (now - pos.last_mark_at) / 60_000);
  const tfMin = TIMEFRAME_MINUTES[timeframe] ?? 5;
  if (inRange && dtMin > 0 && solUsd > 0 && activeTvl > 0 && poolFeeUsd >= 0) {
    const bin = pos.bins.find(b => b.id === Math.min(-1, active)) ?? pos.bins[0];
    const ourBinUsd = bin.sol * solUsd;
    const share = ourBinUsd / (activeTvl + ourBinUsd);
    pos.fees_sol += (poolFeeUsd * (dtMin / tfMin) * share * p.feeHaircut) / solUsd;
  }
  pos.last_mark_at = now;

  const v = valueAt(pos.bins, price);
  const exitCost = p.txCostSol + v.tokenValueSol * (p.swapCostPct / 100);
  const netSol = v.valueSol + pos.fees_sol - pos.costs_sol - exitCost;
  const pnlPct = ((netSol - pos.amount_sol) / pos.amount_sol) * 100;

  if (!inRange && !pos.out_of_range_since) pos.out_of_range_since = now;
  if (inRange) pos.out_of_range_since = null;
  pos.peak_pnl_pct = Math.max(pos.peak_pnl_pct ?? 0, pnlPct);
  if (mgmt.trailingTakeProfit && pos.peak_pnl_pct >= mgmt.trailingTriggerPct) pos.trailing_active = true;

  const ageMin = (now - pos.opened_at) / 60_000;
  // Daily fee yield on active TVL, in percent (same unit as minFeePerTvl24h).
  // Derived from fee/TVL: the API's ratio field can read 0 for pools that do earn.
  const feePerTvl24h = poolFeeUsd >= 0 && activeTvl > 0 ? (poolFeeUsd / activeTvl) * 100 * (1440 / tfMin) : null;
  const view = {
    position: `paper:${pos.id}`,
    pair: pos.pair,
    pnl_pct: Math.round(pnlPct * 100) / 100,
    pnl_pct_suspicious: false,
    active_bin: active,
    lower_bin: lower,
    upper_bin: upper,
    in_range: inRange,
    age_minutes: Math.floor(ageMin),
    minutes_out_of_range: pos.out_of_range_since ? Math.floor((now - pos.out_of_range_since) / 60_000) : 0,
    fee_per_tvl_24h: feePerTvl24h,
    total_value_usd: solUsd > 0 ? netSol * solUsd : null,
  };
  pos.last = { at: now, price, pnl_pct: view.pnl_pct, net_sol: netSol, value_sol: v.valueSol, token_value_sol: v.tokenValueSol, in_range: inRange, active_bin: active, sol_usd: solUsd > 0 ? solUsd : null };

  const rule = getDeterministicCloseRule(view, mgmt);
  if (rule?.rule === 1) return { exit: { reason: rule.reason }, view };
  if (pos.trailing_active && pos.peak_pnl_pct - pnlPct >= mgmt.trailingDropPct) {
    return { exit: { reason: `trailing TP (peak ${pos.peak_pnl_pct.toFixed(2)}%)` }, view };
  }
  if (rule) return { exit: { reason: rule.reason }, view };
  return { exit: null, view };
}

export function closeRecord(pos, reason, now = Date.now()) {
  const last = pos.last ?? {};
  const pnlSol = (last.net_sol ?? pos.amount_sol) - pos.amount_sol;
  return {
    id: pos.id, mint: pos.mint, pool: pos.pool, pair: pos.pair,
    opened_at: pos.opened_at, closed_at: now,
    minutes_held: Math.floor((now - pos.opened_at) / 60_000),
    amount_sol: pos.amount_sol, shape: pos.shape, bins_below: pos.bins_below,
    entry_price: pos.entry_price, exit_price: last.price ?? null,
    fees_sol: round(pos.fees_sol, 6), costs_sol: round(pos.costs_sol, 6),
    pnl_sol: round(pnlSol, 6),
    pnl_pct: last.pnl_pct ?? 0,
    pnl_usd: last.sol_usd ? round(pnlSol * last.sol_usd, 2) : null,
    peak_pnl_pct: round(pos.peak_pnl_pct, 2),
    close_reason: reason,
    wallets: pos.wallets,
  };
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

// ─── Book operations ─────────────────────────────────────────────────────────

export function paperBalance(data = loadPaper(), p = config.paper) {
  const realized = data.closed.reduce((s, r) => s + (r.pnl_sol ?? 0), 0);
  const locked = Object.values(data.open).reduce((s, o) => s + o.amount_sol, 0);
  return { start: p.balanceSol, realized_sol: round(realized, 6), locked_sol: round(locked, 6), available_sol: round(p.balanceSol + realized - locked, 6) };
}

export function paperOpenCount() {
  return Object.keys(loadPaper().open).length;
}

/** Sizing for a paper entry from the virtual balance; null when funds are short. */
export function paperDeployAmount() {
  const { available_sol } = paperBalance();
  if (available_sol < config.management.minSolToOpen + config.management.gasReserve) return null;
  return computeDeployAmount(available_sol);
}

export function openPaper(args) {
  const data = loadPaper();
  const id = `${args.mint.slice(0, 8)}-${Date.now().toString(36)}`;
  const pos = openPaperPosition({ ...args, id });
  data.open[id] = pos;
  savePaper(data);
  log("paper", `Opened ${pos.pair}: ${pos.amount_sol} SOL, ${pos.bins_below} bins ${pos.shape} @ ${pos.entry_price}`);
  return pos;
}

/**
 * Mark every open paper position. `readPool(address)` returns a fresh pool
 * record; failures hold that position for this pass (never close on missing data).
 */
export async function markAllPaper(readPool, { onClose } = {}) {
  const data = loadPaper();
  const ids = Object.keys(data.open);
  if (ids.length === 0) return [];
  const closed = [];
  for (const id of ids) {
    const pos = data.open[id];
    let pool;
    try { pool = await readPool(pos.pool); }
    catch (e) { log("paper_warn", `${pos.pair}: pool read failed (${e.message}) — holding`); continue; }
    const { exit } = markPaperPosition(pos, pool);
    if (!exit) continue;
    const record = closeRecord(pos, exit.reason);
    delete data.open[id];
    data.closed.push(record);
    closed.push(record);
    log("paper", `Closed ${record.pair}: ${record.pnl_pct}% (${record.pnl_sol} SOL) after ${record.minutes_held}m — ${record.close_reason}`);
  }
  savePaper(data);
  for (const record of closed) await onClose?.(record);
  return closed;
}

export function paperSummary() {
  const data = loadPaper();
  return {
    active: paperActive(),
    balance: paperBalance(data),
    edge: computeEdge(data.closed),
    open: Object.values(data.open).map(o => ({
      id: o.id, pair: o.pair, amount_sol: o.amount_sol, opened_at: new Date(o.opened_at).toISOString(),
      pnl_pct: o.last?.pnl_pct ?? null, peak_pnl_pct: round(o.peak_pnl_pct ?? 0, 2), in_range: o.last?.in_range ?? null,
      fees_sol: round(o.fees_sol, 6),
    })),
    recent_closed: data.closed.slice(-20).reverse(),
  };
}
