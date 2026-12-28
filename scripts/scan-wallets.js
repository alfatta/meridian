#!/usr/bin/env node
// Read-only LP wallet scanner. Finds wallets that hold DLMM positions in busy
// token/SOL pools, then ranks them by their closed-position record on Meteora.
// Prints JSON; writes nothing. Needs RPC_URL with getProgramAccounts support.
//
//   node scripts/scan-wallets.js [--pools 15] [--days 30] [--max-wallets 80] [--min-pools 8]

import "../envcrypt.js";
import crypto from "node:crypto";
import bs58 from "bs58";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map(s => s.trim().split(/\s+/)).map(([k, v]) => [k, Number(v)]));
const POOLS = args.pools || 15;
const DAYS = args.days || 30;
const MAX_WALLETS = args["max-wallets"] || 80;
const MIN_POOLS = args["min-pools"] || 8;

const DLMM_PROGRAM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
const SOL = "So11111111111111111111111111111111111111112";
const DISCOVERY = "https://pool-discovery-api.datapi.meteora.ag/pools";
const DATAPI = "https://dlmm.datapi.meteora.ag";
const RPC = process.env.RPC_URL;
if (!RPC) throw new Error("RPC_URL is required");

const sleep = ms => new Promise(r => setTimeout(r, ms));
const POSITION_V2 = bs58.encode(crypto.createHash("sha256").update("account:PositionV2").digest().subarray(0, 8));

async function getJson(url, init) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
    return res.json();
  }
  throw new Error("rate limited");
}

async function topPools() {
  const q = new URLSearchParams({ page_size: "100", timeframe: "24h", sort_by: "fee:desc" });
  const { data } = await getJson(`${DISCOVERY}?${q}`);
  return data
    .filter(p => p.pool_type === "dlmm" && p.token_y?.address === SOL && p.is_blacklisted === false && Number(p.tvl) >= 10_000)
    .slice(0, POOLS)
    .map(p => ({ address: p.pool_address, name: p.name, tvl: Math.round(p.tvl), fee24h: Math.round(p.fee) }));
}

async function positionOwners(pool) {
  const body = {
    jsonrpc: "2.0", id: 1, method: "getProgramAccounts",
    params: [DLMM_PROGRAM, {
      encoding: "base64",
      dataSlice: { offset: 40, length: 32 },
      filters: [{ memcmp: { offset: 0, bytes: POSITION_V2 } }, { memcmp: { offset: 8, bytes: pool } }],
    }],
  };
  const r = await getJson(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (r.error) throw new Error(`getProgramAccounts: ${r.error.message}`);
  return r.result.map(a => bs58.encode(Buffer.from(a.account.data[0], "base64")));
}

async function walletRecord(user) {
  const pools = [];
  for (let page = 1; page <= 4; page++) {
    const q = new URLSearchParams({ user, page: String(page), page_size: "50", days_back: String(DAYS) });
    const r = await getJson(`${DATAPI}/portfolio?${q}`);
    pools.push(...(r.pools ?? []));
    if (!r.hasNext) break;
    await sleep(100);
  }
  const rows = pools.map(p => ({ pnl: Number(p.pnlUsd), pct: Number(p.pnlPctChange), deposit: Number(p.totalDeposit), fee: Number(p.totalFee), pair: `${p.tokenX}-${p.tokenY}`, sol: p.tokenYMint === SOL }))
    .filter(r => Number.isFinite(r.pnl) && Number.isFinite(r.deposit) && r.deposit > 0);
  if (!rows.length) return null;
  const wins = rows.filter(r => r.pnl > 0);
  const losses = rows.filter(r => r.pnl <= 0);
  const sum = xs => xs.reduce((s, x) => s + x, 0);
  const deposits = rows.map(r => r.deposit).sort((a, b) => a - b);
  const totalPnl = sum(rows.map(r => r.pnl));
  const totalDeposit = sum(deposits);
  const worst = Math.min(...rows.map(r => r.pct));
  const topWinShare = wins.length ? Math.max(...wins.map(r => r.pnl)) / Math.max(1e-9, sum(wins.map(r => r.pnl))) : 1;
  return {
    pools_closed: rows.length,
    sol_pair_share: Math.round((rows.filter(r => r.sol).length / rows.length) * 100),
    win_rate: Math.round((wins.length / rows.length) * 100),
    pnl_usd: Math.round(totalPnl),
    fees_usd: Math.round(sum(rows.map(r => r.fee))),
    roi_pct: Math.round((totalPnl / totalDeposit) * 1000) / 10,
    median_deposit_usd: Math.round(deposits[Math.floor(deposits.length / 2)]),
    avg_win_pct: wins.length ? Math.round(sum(wins.map(r => r.pct)) / wins.length * 10) / 10 : 0,
    avg_loss_pct: losses.length ? Math.round(sum(losses.map(r => r.pct)) / losses.length * 10) / 10 : 0,
    worst_pct: Math.round(worst * 10) / 10,
    top_win_share: Math.round(topWinShare * 100), // % of all winnings from the single best pool
  };
}

const pools = await topPools();
const seen = new Map(); // wallet -> pools it is in
for (const p of pools) {
  try {
    const owners = new Set(await positionOwners(p.address));
    p.lps = owners.size;
    for (const o of owners) seen.set(o, [...(seen.get(o) ?? []), p.name]);
  } catch (e) { p.error = e.message; }
  await sleep(250);
}

// Wallets active in several hot pools first; then fill up to MAX_WALLETS.
const candidates = [...seen].sort((a, b) => b[1].length - a[1].length).slice(0, MAX_WALLETS);
const results = [];
for (const [wallet, inPools] of candidates) {
  try {
    const rec = await walletRecord(wallet);
    if (rec) results.push({ wallet, open_in: inPools.length, ...rec });
  } catch (e) { results.push({ wallet, error: e.message }); }
  await sleep(150);
}

// Consistent, not lucky: enough closed pools, profitable, wins not from one pool,
// no catastrophic blow-ups, mostly token/SOL pairs like the bot trades.
const qualified = results.filter(r => !r.error &&
  r.pools_closed >= MIN_POOLS && r.pnl_usd > 0 && r.roi_pct > 0 && r.win_rate >= 55 &&
  r.top_win_share <= 50 && r.worst_pct > -60 && r.sol_pair_share >= 70);
qualified.sort((a, b) => b.roi_pct * Math.sqrt(b.pools_closed) - a.roi_pct * Math.sqrt(a.pools_closed));

console.log(JSON.stringify({
  scanned_at: new Date().toISOString(), days: DAYS,
  pools: pools.map(({ address, name, tvl, fee24h, lps, error }) => ({ name, address, tvl, fee24h, lps, error })),
  wallets_seen: seen.size, wallets_checked: results.length,
  errors: results.filter(r => r.error).length,
  qualified,
  near_misses: results.filter(r => !r.error && !qualified.includes(r) && r.pnl_usd > 0 && r.pools_closed >= 4).sort((a, b) => b.roi_pct - a.roi_pct).slice(0, 10),
}, null, 2));
