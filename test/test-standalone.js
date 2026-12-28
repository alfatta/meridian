/**
 * Unit tests for the standalone wallet-trigger pipeline (no network, no wallet).
 * Run: node test/test-standalone.js
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bs58 from "bs58";
import { config } from "../config.js";
import { MonitorStore, qualifyingEvents, acceptEvents, finishSignal } from "../standalone/store.js";
import { decodeEvents, transactionEntries } from "../standalone/events.js";
import { aggregateTokenAccounts } from "../standalone/balances.js";
import { rejectToken, rejectPool } from "../standalone/screening.js";
import { withWalletLock } from "../standalone/transactions.js";
import { getDeterministicCloseRule, computeBinsBelow } from "../exit-rules.js";
import { formatCloseMessage } from "../telegram.js";
import { verifySwapOrder } from "../tools/wallet.js";
import { computeEdge } from "../performance.js";
import { createAuth, readCookie } from "../dashboard/auth.js";
import { redact, parseLogLine, walletStats, equityCurve, buildSnapshot } from "../dashboard/snapshot.js";
import { binWeights, buildBins, valueAt, openPaperPosition, markPaperPosition, closeRecord } from "../standalone/paper.js";

const options = {
  walletThreshold: 2,
  windowSec: 120,
  screeningDeadlineSec: 120,
  minDepositSol: 0.1,
  cooldownSec: 300,
  walletGroups: {},
};

let failed = 0;
function check(name, cond, detail = "") {
  const ok = !!cond;
  if (!ok) failed++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

const MINT = "Mint111111111111111111111111111111111111111";
const POOL_A = "Po01AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const POOL_B = "Po02BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const W1 = "Wa11eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const W2 = "Wa22eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const W3 = "Wa33eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const pk = s => ({ toString: () => s });

function entry(overrides = {}) {
  return {
    id: `sig:${overrides.wallet ?? W1}:${overrides.position ?? "pos1"}`,
    signature: "sig",
    wallet: W1, position: "pos1", pool: POOL_A, mint: MINT,
    at: Date.now(), slot: 100, depositSol: 1, shares: "1000",
    ...overrides,
  };
}

// ─── Token-level trigger ─────────────────────────────────────────────────────
console.log("\n[1] qualifyingEvents — aggregation, dedup, grouping, dust, expiry");

{
  const now = Date.now();
  const evts = [
    entry({ wallet: W1, pool: POOL_A, position: "p1", at: now - 90_000 }),
    entry({ wallet: W1, pool: POOL_B, position: "p2", at: now - 30_000 }), // same wallet, later counts
    entry({ wallet: W2, pool: POOL_A, position: "p3", at: now - 10_000 }),
  ];
  const q = qualifyingEvents(evts, MINT, options, now);
  check("cross-pool entries by the same wallet count once", q.length === 2 && q.find(e => e.wallet === W1).position === "p2", JSON.stringify(q.map(e => e.position)));

  const grouped = qualifyingEvents([
    entry({ wallet: W1, at: now - 10_000 }),
    entry({ wallet: W2, at: now - 20_000 }),
    entry({ wallet: W3, at: now - 5_000 }),
  ], MINT, { ...options, walletGroups: { [W1]: "op1", [W2]: "op1" } }, now);
  check("wallets sharing an operator group count once", grouped.length === 2 && grouped.every(e => e.wallet !== W2), JSON.stringify(grouped.map(e => e.wallet)));

  check("dust deposits excluded", qualifyingEvents([entry({ wallet: W1, depositSol: 0.01 })], MINT, options, now).length === 0);
  check("events past the window excluded", qualifyingEvents([entry({ wallet: W1, at: now - 121_000 })], MINT, options, now).length === 0);
  check("other mints ignored", qualifyingEvents([entry({ wallet: W1, mint: "Other111111111111111111111111111111111111111" })], MINT, options, now).length === 0);
}

console.log("\n[2] acceptEvents / finishSignal — thresholds, cooldowns, dedup");
{
  const file = path.join(os.tmpdir(), `wm-test-${Date.now()}.json`);
  const store = new MonitorStore(file);
  const now = Date.now();

  const first = acceptEvents(store, [entry({ wallet: W1 })], options, now);
  check("one wallet does not trigger", first.length === 0);

  const second = acceptEvents(store, [entry({ wallet: W2, position: "p3" })], options, now + 1000);
  check("second distinct wallet triggers a signal", second.length === 1 && second[0].mint === MINT);
  check("signal deadline set from screening window", Math.abs(second[0].deadline - (now + 1000 + options.screeningDeadlineSec * 1000)) < 5);

  const third = acceptEvents(store, [entry({ wallet: W3, position: "p4" })], options, now + 2000);
  check("no duplicate signal while one is active", third.length === 0);

  // Duplicate event ids must not inflate anything.
  const dup = acceptEvents(store, [entry({ wallet: W2, position: "p3" })], options, now + 3000);
  check("duplicate event ids ignored", dup.length === 0 && store.data.events.filter(e => e.id === `sig:${W2}:p3`).length === 1);

  finishSignal(store, second[0], "test done", options, now + 4000);
  const stale = acceptEvents(store, [], options, now + 5000);
  check("completed signal not reused within cooldown", stale.length === 0 && second[0].done && second[0].cooldownUntil === now + 4000 + options.cooldownSec * 1000);

  // After the cooldown, only events newer than the close can form a new signal.
  const afterCooldown = now + 4000 + options.cooldownSec * 1000 + 1000;
  const retriggerOld = acceptEvents(store, [entry({ wallet: W3, position: "p5", at: now })], options, afterCooldown);
  check("old events cannot re-trigger after cooldown", retriggerOld.length === 0);
  const retriggerFresh = acceptEvents(store, [
    entry({ wallet: W3, position: "p6", at: afterCooldown - 1000 }),
    entry({ wallet: W1, position: "p7", at: afterCooldown - 500, pool: POOL_B }),
  ], options, afterCooldown);
  check("fresh events re-trigger after cooldown", retriggerFresh.length === 1);

  // Restart recovery: a new store instance must load the same history.
  const reopened = new MonitorStore(file);
  check("state persists across restart", reopened.data.events.length === store.data.events.length && reopened.data.signals[MINT] != null);

  // Attempt records expire after a day (unless mid-submit).
  reopened.data.attempts[MINT] = { at: Date.now() - 25 * 3600_000, status: "failed", failures: 1 };
  reopened.data.attempts["Mint999999999999999999999999999999999999999"] = { at: Date.now() - 25 * 3600_000, status: "submitting" };
  reopened.prune();
  check("attempt records pruned after 24h except mid-submit", reopened.data.attempts[MINT] === undefined && Object.keys(reopened.data.attempts).length === 1);

  fs.rmSync(file, { force: true });
  const bad = path.join(os.tmpdir(), `wm-bad-${Date.now()}.json`);
  fs.writeFileSync(bad, JSON.stringify({ version: 99 }));
  let refused = false;
  try { new MonitorStore(bad); } catch { refused = true; }
  check("invalid monitor state refused, not discarded", refused);
  fs.rmSync(bad, { force: true });
}

// ─── Event decoding ──────────────────────────────────────────────────────────
console.log("\n[3] decodeEvents — only verified DLMM program, only CPI events");
{
  const coder = { decode: payload => {
    const buf = Buffer.from(payload, "base64");
    const kind = buf.subarray(0, 4).toString("utf8");
    if (kind === "ADD1") return { name: "addLiquidity", data: { from: pk(W1), position: pk("pos1"), lbPair: pk(POOL_A), amounts: [{ toString: () => "100000000" }, { toString: () => "500000000" }] } };
    if (kind === "ADD2") return { name: "addLiquidity", data: { from: pk(W2), position: pk("pos2"), lbPair: pk(POOL_A), amounts: [{ toString: () => "100000000" }, { toString: () => "500000000" }] } };
    if (kind === "REMV") return { name: "removeLiquidity", data: {} };
    return null;
  } };
  const cpi = kind => Buffer.concat([Buffer.from([228, 69, 165, 46, 81, 203, 154, 29]), Buffer.from(kind), Buffer.alloc(8)]);
  const PROGRAM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const OTHER = "Vote111111111111111111111111111111111111111";
  const tx = (instructions, { err = null } = {}) => ({
    blockTime: Math.floor(Date.now() / 1000),
    meta: { err, innerInstructions: [{ index: 0, instructions }] },
    transaction: { message: { staticAccountKeys: [pk(PROGRAM), pk(OTHER)] } },
  });
  const ix = (programIdx, data) => ({ programIdIndex: programIdx, data: bs58.encode(data) });

  const decoded = decodeEvents(tx([ix(0, cpi("ADD1")), ix(1, cpi("ADD2")), ix(0, cpi("REMV"))]), coder);
  check("decodes DLMM CPI events only", decoded.length === 2 && decoded.filter(e => e.name === "addLiquidity").length === 1);
  check("failed transaction yields nothing", decodeEvents(tx([ix(0, cpi("ADD1"))], { err: "x" }), coder).length === 0);
  check("missing blockTime yields nothing", decodeEvents({ ...tx([ix(0, cpi("ADD1"))]), blockTime: null }, coder).length === 0);
  const junk = decodeEvents(tx([{ programIdIndex: 0, data: bs58.encode(Buffer.alloc(32)) }]), coder);
  check("non-CPI instruction data ignored", junk.length === 0);
}

console.log("\n[4] transactionEntries — rebalances, ownership, quote side, dust");
{
  const now = Date.now();
  const coder = { decode: payload => {
    const kind = Buffer.from(payload, "base64").subarray(0, 4).toString("utf8");
    if (kind === "ADD1") return { name: "addLiquidity", data: { from: pk(W1), position: pk("pos1"), lbPair: pk(POOL_A), amounts: [{ toString: () => "100000000" }, { toString: () => "500000000" }] } };
    if (kind === "DUST") return { name: "addLiquidity", data: { from: pk(W1), position: pk("pos1"), lbPair: pk(POOL_A), amounts: [{ toString: () => "1000000" }, { toString: () => "10000000" }] } };
    if (kind === "REMV") return { name: "removeLiquidity", data: {} };
    return null;
  } };
  const cpi = kind => Buffer.concat([Buffer.from([228, 69, 165, 46, 81, 203, 154, 29]), Buffer.from(kind), Buffer.alloc(8)]);
  const inner = kind => [{ index: 0, instructions: [{ programIdIndex: 0, data: bs58.encode(cpi(kind)) }] }];
  const snapshot = async (position, wallet, pool) => wallet === W1 && pool === POOL_A ? {
    shares: "1000", xMint: MINT, yMint: config.tokens.SOL, lower: 50, upper: 90, active: 60, inRange: true,
  } : null;
  const DLMM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const tx = (kind = "ADD1", extra = {}) => ({
    meta: { err: null, innerInstructions: inner(kind) },
    transaction: { message: { staticAccountKeys: [pk(DLMM)] } },
    blockTime: Math.floor(now / 1000) - 3, slot: 500, ...extra,
  });

  const entries = await transactionEntries(tx(), "sig", W1, options, snapshot, coder, now);
  check("valid SOL-side deposit extracted", entries.length === 1 && entries[0].mint === MINT && Math.abs(entries[0].depositSol - 0.5) < 1e-9);

  check("stale transaction ignored", (await transactionEntries(tx("ADD1", { blockTime: Math.floor(now / 1000) - 500 }), "sig", W1, options, snapshot, coder, now)).length === 0);
  check("other wallet's deposit ignored", (await transactionEntries(tx(), "sig", W2, options, snapshot, coder, now)).length === 0);
  check("position snapshot mismatch ignored", (await transactionEntries(tx(), "sig", W1, options, async () => null, coder, now)).length === 0);

  const removeThenAdd = [{ index: 0, instructions: [
    { programIdIndex: 0, data: bs58.encode(cpi("REMV")) },
    { programIdIndex: 0, data: bs58.encode(cpi("ADD1")) },
  ] }];
  check("withdraw-and-redeposit is not an entry", (await transactionEntries({ ...tx(), meta: { err: null, innerInstructions: removeThenAdd } }, "sig", W1, options, snapshot, coder, now)).length === 0);

  check("dust deposit filtered", (await transactionEntries(tx("DUST"), "sig", W1, options, snapshot, coder, now)).length === 0);

  const tokenOnly = async () => ({ shares: "1000", xMint: MINT, yMint: "Othr111111111111111111111111111111111111111", lower: 50, upper: 90, active: 60, inRange: true });
  check("token-only (inventory) pair filtered", (await transactionEntries(tx(), "sig", W1, options, tokenOnly, coder, now)).length === 0);
}

// ─── Balances ────────────────────────────────────────────────────────────────
console.log("\n[5] aggregateTokenAccounts — SPL + Token-2022, no phantom zeros");
{
  const acct = (mint, amount, decimals) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount: String(amount), decimals } } } } } });
  const tokens = aggregateTokenAccounts([
    { value: [acct(MINT, 1000, 6), acct(config.tokens.USDC, 0, 6)] },
    { value: [acct(MINT, 2500, 6)] },
  ]);
  check("same mint aggregated across programs", tokens.length === 1 && tokens[0].balance === 0.0035 && tokens[0].mint === MINT);
  check("zero-balance accounts dropped", !tokens.some(t => t.mint === config.tokens.USDC));
  let conflicted = false;
  try { aggregateTokenAccounts([{ value: [acct(MINT, 1, 6)] }, { value: [acct(MINT, 1, 9)] }]); } catch { conflicted = true; }
  check("conflicting decimals rejected", conflicted);
}

// ─── Screening gates ─────────────────────────────────────────────────────────
console.log("\n[6] rejectToken / rejectPool — missing data never passes");
{
  const now = Date.now();
  const base = {
    id: MINT, updatedAt: new Date(now - 10_000).toISOString(),
    audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 30, botHoldersPercentage: 10 },
    fees: 50, launchpad: null, holderCount: 800, mcap: 400_000, organicScore: 75,
    createdAt: new Date(now - 3 * 3600_000).toISOString(),
  };
  check("healthy token passes", rejectToken(base, MINT, config.screening, now) === null);
  check("mint mismatch rejected", rejectToken(base, POOL_A, config.screening, now) !== null);
  check("stale token data rejected", rejectToken({ ...base, updatedAt: new Date(now - 300_000).toISOString() }, MINT, config.screening, now) !== null);
  check("missing audit rejected", rejectToken({ ...base, audit: undefined }, MINT, config.screening, now) !== null);
  check("mint authority still enabled rejected", rejectToken({ ...base, audit: { ...base.audit, mintAuthorityDisabled: false } }, MINT, config.screening, now) !== null);
  check("unknown holder concentration rejected", rejectToken({ ...base, audit: { ...base.audit, topHoldersPercentage: null } }, MINT, config.screening, now) !== null);

  const pool = {
    pool_type: "dlmm", is_blacklisted: false,
    token_x: { address: MINT, warnings: [] },
    token_y: { address: config.tokens.SOL, warnings: [], organic_score: 75 },
    tvl: 50_000, active_tvl: 40_000, volume: 5_000, fee_active_tvl_ratio: 0.1,
    dlmm_params: { bin_step: 100 }, volatility: 3.2, pool_price: 1.5,
  };
  check("healthy pool passes", rejectPool(pool, MINT, config.screening) === null);
  check("wrong pool type rejected", rejectPool({ ...pool, pool_type: "clmm" }, MINT, config.screening) !== null);
  check("wrong quote side rejected", rejectPool({ ...pool, token_y: { ...pool.token_y, address: "USDTMint11111111111111111111111111111111111" } }, MINT, config.screening) !== null);
  check("pool token warning rejected", rejectPool({ ...pool, token_x: { ...pool.token_x, warnings: [{ severity: "danger" }] } }, MINT, config.screening) !== null);
  check("unknown TVL rejected", rejectPool({ ...pool, tvl: null }, MINT, config.screening) !== null);
  check("TVL above cap rejected", rejectPool({ ...pool, tvl: 10_000_000 }, MINT, config.screening) !== null);
}

// ─── Coordination + rules ────────────────────────────────────────────────────
console.log("\n[7] withWalletLock — exits jump the queue, never concurrent");
{
  const order = [];
  const job = (label, ms) => async () => { order.push(`start:${label}`); await new Promise(r => setTimeout(r, ms)); order.push(`end:${label}`); };
  const first = withWalletLock(job("deploy", 40), 0);
  const second = withWalletLock(job("close", 1), 10);
  const third = withWalletLock(job("claim", 1), 5);
  await Promise.all([first, second, third]);
  check("serialized execution", order[0] === "start:deploy" && order[1] === "end:deploy");
  check("exit priority runs before other writes", order[2] === "start:close" && order[4] === "start:claim");
}

console.log("\n[8] deterministic rules");
{
  const pos = base => ({ position: "Pos111111111111111111111111111111111111111", pair: "T/SOL", pnl_pct: 0, active_bin: 100, upper_bin: 100, minutes_out_of_range: 0, age_minutes: 90, fee_per_tvl_24h: 10, ...base });
  const mgmt = { ...config.management };
  check("stop loss closes", getDeterministicCloseRule(pos({ pnl_pct: -60 }), mgmt)?.rule === 1);
  check("take profit closes", getDeterministicCloseRule(pos({ pnl_pct: 10 }), mgmt)?.rule === 2);
  check("pumped far above range closes", getDeterministicCloseRule(pos({ active_bin: 130 }), mgmt)?.rule === 3);
  check("suspect PnL never closes on PnL rules", getDeterministicCloseRule(pos({ pnl_pct: -95, pnl_pct_suspicious: true }), mgmt) === null);

  const lo = config.strategy.minBinsBelow, hi = config.strategy.maxBinsBelow;
  const tiny = computeBinsBelow(0.01), mid = computeBinsBelow(2.5), huge = computeBinsBelow(50);
  check("bins scale with volatility and clamp", tiny === lo && mid > lo && mid < hi && huge === hi);
  let threw = false;
  try { computeBinsBelow(null); } catch { threw = true; }
  check("unknown volatility refuses to deploy", threw);
}

// ─── Upstream issue regressions ──────────────────────────────────────────────
{
  // #112: every runtime finishSignal call must pass the cooldown options.
  const runtimeSrc = fs.readFileSync(new URL("../standalone/runtime.js", import.meta.url), "utf8");
  const calls = runtimeSrc.match(/finishSignal\([^\n]*\);/g) ?? [];
  check("runtime passes options to every finishSignal call", calls.length > 0 && calls.every(c => c.includes("config.standalone")), calls.filter(c => !c.includes("config.standalone")).join(" | "));
  const sig = { mint: "m" };
  let threw = false;
  try { finishSignal({ save() {} }, sig, "x", undefined, 1000); } catch { threw = true; }
  check("finishSignal without options falls back instead of throwing", !threw && sig.done && sig.cooldownUntil === 1000 + 300_000);

  // Telegram HTML: exit reasons such as "PnL <= -50%" must be escaped.
  const msg = formatCloseMessage({ pair: "A<B>-SOL", pnlUsd: -1, pnlPct: -2, reason: "Stop loss: PnL -51% <= -50% & falling" });
  check("close message escapes reason and pair", msg.includes("&lt;= -50% &amp; falling") && msg.includes("A&lt;B&gt;-SOL") && !msg.includes("<="));
  check("close message without reason omits the line", !formatCloseMessage({ pair: "X", pnlUsd: 1, pnlPct: 1 }).includes("Reason"));

  // #111: swap transactions are verified before signing.
  const me = "11111111111111111111111111111111";
  const tx = payer => ({ message: { staticAccountKeys: [{ toString: () => payer }] } });
  const base = { order: { inputMint: "IN", outputMint: "OUT", inAmount: "100" }, wallet: me, inputMint: "IN", outputMint: "OUT", amount: "100" };
  const refuses = args => { try { verifySwapOrder(args); return false; } catch { return true; } };
  check("swap verification accepts a matching order", !refuses({ ...base, tx: tx(me) }));
  check("swap verification rejects a foreign fee payer", refuses({ ...base, tx: tx("Other") }));
  check("swap verification rejects a mismatched mint", refuses({ ...base, tx: tx(me), order: { ...base.order, outputMint: "EVIL" } }));
  check("swap verification rejects a mismatched amount", refuses({ ...base, tx: tx(me), order: { ...base.order, inAmount: "999" } }));

  // No referral fee is charged unless the operator opts in.
  if (!process.env.JUPITER_REFERRAL_ACCOUNT) check("no default Jupiter referral account", config.jupiter.referralAccount === "" && config.jupiter.referralFeeBps === 0);

  // Rule 5 honours minAgeBeforeYieldCheck instead of a hardcoded 60 minutes.
  const yieldPos = { pnl_pct: 0, active_bin: 100, upper_bin: 120, lower_bin: 50, fee_per_tvl_24h: 1, age_minutes: 90 };
  const m = { ...config.management, stopLossPct: -50, takeProfitPct: 1000, minFeePerTvl24h: 7 };
  check("low-yield rule respects configured minimum age", getDeterministicCloseRule(yieldPos, { ...m, minAgeBeforeYieldCheck: 120 }) === null && getDeterministicCloseRule(yieldPos, { ...m, minAgeBeforeYieldCheck: 60 })?.rule === 5);
}

// ─── Edge metrics and stale exit ─────────────────────────────────────────────
{
  // 9 wins of +5% and one -50% loss: 90% win rate, negative EV.
  const rows = [...Array(9).fill({ pnl_pct: 5, pnl_usd: 1 }), { pnl_pct: -50, pnl_usd: -10 }];
  const e = computeEdge(rows);
  check("edge flags negative EV behind a high win rate", e.win_rate_pct === 90 && e.ev_pct < 0 && /losses are too large/.test(e.warning), JSON.stringify(e));
  check("edge reports breakeven win rate", Math.abs(e.breakeven_win_rate_pct - 90.91) < 0.01 && e.payoff_ratio === 0.1);
  check("edge of no data is null", computeEdge([]) === null);

  const base = { pnl_pct: -1, active_bin: 100, upper_bin: 120, lower_bin: 50, fee_per_tvl_24h: 50, age_minutes: 200 };
  const m = { ...config.management, stopLossPct: -50, takeProfitPct: 1000, minFeePerTvl24h: 7 };
  check("stale exit is off by default", getDeterministicCloseRule(base, { ...m, maxPositionAgeMinutes: null }) === null);
  check("stale exit closes an old losing position", getDeterministicCloseRule(base, { ...m, maxPositionAgeMinutes: 180, maxPositionAgePnlPct: 0 })?.rule === 6);
  check("stale exit keeps a young or profitable position",
    getDeterministicCloseRule({ ...base, age_minutes: 100 }, { ...m, maxPositionAgeMinutes: 180 }) === null &&
    getDeterministicCloseRule({ ...base, pnl_pct: 2 }, { ...m, maxPositionAgeMinutes: 180, maxPositionAgePnlPct: 0 }) === null);
  check("stale exit ignores unknown PnL", getDeterministicCloseRule({ ...base, pnl_pct: null }, { ...m, maxPositionAgeMinutes: 180 }) === null);
}

// ─── Paper trading model ─────────────────────────────────────────────────────
{
  const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));
  const w = binWeights(10, "bid_ask");
  check("bin weights sum to 1 and bid_ask leans away from entry", near(w.reduce((s, x) => s + x, 0), 1) && w[9] > w[0]);
  check("curve leans toward entry, spot is uniform", binWeights(10, "curve")[0] > binWeights(10, "curve")[9] && new Set(binWeights(4, "spot")).size === 1);

  const bins = buildBins({ amountSol: 1, entryPrice: 1, binStep: 100, binsBelow: 69, shape: "spot" });
  check("untouched range is worth its SOL", near(valueAt(bins, 1).valueSol, 1) && valueAt(bins, 1).tokens === 0);
  const below = 0.4; // under every bin: fully converted to tokens
  const allTokens = bins.reduce((s, b) => s + b.sol / b.price, 0) * below;
  check("price under the range holds only tokens", near(valueAt(bins, below).valueSol, allTokens) && valueAt(bins, below).solSide === 0);
  check("a drop through the range loses value", valueAt(bins, 0.7).valueSol < 1 && valueAt(bins, 0.7).valueSol > allTokens);

  const p = { balanceSol: 5, markSec: 15, feeHaircut: 0.5, swapCostPct: 1, txCostSol: 0.0005, enabled: true };
  const mgmt = { ...config.management, stopLossPct: -15, takeProfitPct: 1000, trailingTakeProfit: true, trailingTriggerPct: 3, trailingDropPct: 1.5,
    outOfRangeBinsToClose: 10, outOfRangeWaitMinutes: 30, minFeePerTvl24h: 0, maxPositionAgeMinutes: null };
  const pool = (price, extra = {}) => ({ pool_address: "POOL", name: "TEST-SOL", pool_price: price, dlmm_params: { bin_step: 100 },
    token_y: { price: 100 }, active_tvl: 10_000, fee: 0, ...extra });
  const open = (shape = "bid_ask") => openPaperPosition({ id: "t", mint: "MINT", pool: pool(1), amountSol: 1, binsBelow: 69, shape, now: 0, p });
  const opts = now => ({ now, mgmt, p, timeframe: "5m" });

  const flat = open();
  const r0 = markPaperPosition(flat, pool(1), opts(60_000));
  check("flat price without fees nets only the costs", r0.exit === null && near(flat.last.net_sol, 1 - 0.001) && flat.last.in_range);

  const fees = open();
  markPaperPosition(fees, pool(0.99, { fee: 1000 }), opts(5 * 60_000));
  check("fees accrue while in range", fees.fees_sol > 0);
  const oor = open();
  markPaperPosition(oor, pool(1.5, { fee: 1000 }), opts(5 * 60_000));
  check("no fees above the range", oor.fees_sol === 0 && oor.last.in_range === false);

  // bid_ask keeps most SOL far below entry, so a 40% drop is buffered...
  const buffered = open();
  const rb = markPaperPosition(buffered, pool(0.6), opts(60_000));
  check("bid_ask buffers a drop that is still inside the range", rb.exit === null && buffered.last.pnl_pct < 0 && buffered.last.pnl_pct > -15);
  // ...but a dump through the whole range hits the stop.
  const dump = open();
  const rd = markPaperPosition(dump, pool(0.3), opts(60_000));
  check("stop loss closes a dumped paper position", /stop loss/.test(rd.exit?.reason ?? ""), JSON.stringify(rd.view));

  const trail = open("spot");
  markPaperPosition(trail, pool(0.99, { fee: 100_000 }), opts(5 * 60_000));
  const peak = trail.peak_pnl_pct;
  const rt = markPaperPosition(trail, pool(0.75), opts(6 * 60_000));
  check("trailing TP arms on a fee-driven peak and fires on the drop", peak >= 3 && trail.trailing_active && /trailing/.test(rt.exit?.reason ?? ""), `peak=${peak} now=${trail.last.pnl_pct}`);

  const held = open();
  const rn = markPaperPosition(held, pool(null), opts(60_000));
  const y = open();
  const ry = markPaperPosition(y, pool(1, { fee: 5 }), opts(60_000));
  check("daily fee yield derives from fee and active TVL", near(ry.view.fee_per_tvl_24h, (5 / 10_000) * 100 * 288));
  check("missing price never closes a paper position", rn.exit === null && rn.skipped);

  const far = open();
  const rf = markPaperPosition(far, pool(Math.pow(1.01, 15)), opts(60_000));
  check("pumped far above range closes", rf.exit?.reason === "pumped far above range");
  const rec = closeRecord(far, rf.exit.reason, 120_000);
  check("close record carries PnL in SOL and USD", near(rec.pnl_sol, far.last.net_sol - 1, 1e-6) && rec.pnl_usd === Math.round(rec.pnl_sol * 100 * 100) / 100 && rec.minutes_held === 2);
}

// ─── Dashboard: auth and read-only snapshot ──────────────────────────────────
{
  let t = 1_000;
  const auth = createAuth("correct-horse", { secret: Buffer.alloc(32, 7), now: () => t });
  let weak = false;
  try { createAuth("short"); } catch { weak = true; }
  check("dashboard refuses a missing or short password", weak);
  const { token } = auth.issue();
  check("session token verifies, tampering fails", auth.verify(token) && !auth.verify(token.replace(/.$/, c => (c === "A" ? "B" : "A"))) && !auth.verify("123.abc") && !auth.verify(undefined));
  check("cookie parser finds the session", readCookie(`a=1; meridian_session=${encodeURIComponent(token)}; b=2`) === token);
  check("correct password logs in", auth.login("ip", "correct-horse").ok);
  for (let i = 0; i < 4; i++) auth.login("ip2", "nope");
  const fifth = auth.login("ip2", "nope");
  const lockedEvenIfRight = auth.login("ip2", "correct-horse");
  check("five failures lock the client out, even for the right password", !fifth.ok && fifth.retryAfterSec > 0 && !lockedEvenIfRight.ok);
  check("other clients are not locked", auth.login("ip3", "correct-horse").ok);
  t += 16 * 60_000;
  check("lockout expires and sessions expire", auth.login("ip2", "correct-horse").ok && (t += 8 * 24 * 3600_000, !auth.verify(token)));

  const leaked = redact("Computing PnL from RPC (https://mainnet.helius-rpc.com/?api-key=0123456789abcdef0123)... https://rpc.example.com/v2/abcdefghijklmnopqrstuvwxyz123456");
  check("log redaction hides API keys", !leaked.includes("0123456789abcdef") && !leaked.includes("abcdefghijklmnop") && leaked.includes("api-key=***"));
  const line = parseLogLine("[2026-12-28T01:02:03.000Z] [PAPER] Opened X-SOL");
  check("log lines parse into time, category, message", line.at === "2026-12-28T01:02:03.000Z" && line.category === "paper" && line.message === "Opened X-SOL");

  const trades = [
    { closed_at: 2, pnl_sol: -0.1, pnl_pct: -10, wallets: ["A", "B"], pair: "P2" },
    { closed_at: 1, pnl_sol: 0.05, pnl_pct: 5, wallets: ["A", "A"], pair: "P1" },
  ];
  const ws = walletStats(trades);
  check("wallet attribution counts each trade once per wallet", ws.A.trades === 2 && ws.B.trades === 1 && Math.abs(ws.A.pnl_sol + 0.05) < 1e-9);
  const eq = equityCurve(trades, 5);
  check("equity curve is chronological and cumulative", eq[0].pair === "P1" && Math.abs(eq[1].balance - 4.95) < 1e-9);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-dash-"));
  const f = name => path.join(dir, name);
  fs.writeFileSync(f("user-config.json"), JSON.stringify({ shadowMode: true, stopLossPct: -15, walletKey: "SECRET", rpcUrl: "https://x/?api-key=SECRET" }));
  fs.writeFileSync(f("paper-positions.json"), "{not json");
  const snap = buildSnapshot({ userConfig: f("user-config.json"), monitor: f("none.json"), paper: f("paper-positions.json"), wallets: f("none2.json"), lessons: f("none3.json"), lock: f("none.lock") });
  check("snapshot never exposes secrets from user-config", !JSON.stringify(snap).includes("SECRET") && snap.settings.stopLossPct === -15);
  check("unreadable paper state is reported, not shown as empty", snap.paper.status === "error" && snap.paper.balance === null);
  check("missing monitor state reads as missing", snap.signals.status === "missing");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failed === 0 ? "\nALL TESTS PASSED" : `\n${failed} TEST(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
