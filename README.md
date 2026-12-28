# Meridian

Standalone wallet-triggered Meteora DLMM bot for Solana. It waits for fresh LP entries by tracked wallets, screens the matching token, and manages positions with deterministic rules. No LLM or Meridian server is required.

## Flow

1. Watch tracked LP wallets through Solana WebSocket notifications, with signature backfill for missed events.
2. Count distinct wallets adding meaningful quote-side liquidity to the same **mint address**, across pools, within a rolling window (default: two wallets in 120 seconds).
3. Screen that mint and its eligible token/SOL pools using Meteora and Jupiter data and on-chain token checks.
4. Recheck exposure, price movement, balances, and transaction safety before entry. Failed screening waits within a bounded deadline.
5. Monitor positions independently and execute rule-based closes and fee claims.

Shadow mode is the default and forces `DRY_RUN=true` for all transaction paths. It records proposals without submitting them. Read [user-config.example.json](user-config.example.json) for supported settings. Monitoring and screening implementation details are in [standalone/](standalone/).

## Setup

Use Node.js 18 or newer and a Solana RPC provider supporting WebSocket subscriptions and transaction history.

```sh
npm install
npm run setup
node cli.js wallets add --wallet ADDRESS --name NAME
node cli.js wallets add --wallet OTHER_ADDRESS --name OTHER_NAME
npm start
```

Setup writes `user-config.json` and starts with shadow mode enabled. It preserves existing settings when prompts are left blank. Set credentials in your environment or local `.env`; see [.env.example](.env.example). For read-only operation, `WALLET_ADDRESS` / `walletAddress` can identify the portfolio without a private key. Live signing requires `WALLET_PRIVATE_KEY`.

Supported infrastructure overrides:

| Variable | Purpose |
|---|---|
| `RPC_URL` | Default Solana endpoint and transaction submission |
| `MONITOR_RPC_URL`, `MONITOR_WS_URL` | Wallet monitoring endpoints |
| `BALANCE_RPC_URL` | Standard SOL and token balance reads |
| `FALLBACK_RPC_URL` | Fallback for monitor/balance reads |
| `PNL_SOURCE` | `meteora` (default) or `rpc` |
| `PNL_RPC_URL` | Optional on-chain PnL engine endpoint |
| `JUPITER_API_KEY` | Jupiter price and swap access |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional outbound notifications |

Balances use standard RPC, including SPL Token and Token-2022. PnL defaults to Meteora portfolio and position APIs, with an on-chain fallback. Jupiter supplies prices, token data, and swaps. Telegram is notification-only; the previous agent chat and command menus are archived.

### Paper trading

In shadow mode, every proposal also opens a simulated position (`paperTrading`, on by default). It is sized from a virtual balance (`paperBalanceSol`), re-priced against live Meteora pool data every `paperMarkSec`, and closed by the same exit rules as live positions (stop loss, take profit, trailing, out-of-range, low yield, stale). `node cli.js paper` shows the book: balance, open positions, recent closes, and the edge block (EV, payoff ratio, breakeven win rate).

The model splits SOL over the configured bins below the entry price using the strategy shape; bins the price has crossed are valued as tokens bought at the bin price. Fees are estimated from pool fees and your share of the active bin, multiplied by `paperFeeHaircut`; transaction cost (`paperTxCostSol`) and the swap back to SOL (`paperSwapCostPct`) are deducted. Results are estimates, stored separately in `paper-positions.json`, and never mix with live performance or pool cooldowns.

Swaps carry no Jupiter referral fee unless you set `JUPITER_REFERRAL_ACCOUNT` and `JUPITER_REFERRAL_FEE_BPS`.

To enable live trading, review your thresholds, wallet list, and shadow results, set `shadowMode` to `false`, remove any `DRY_RUN=true` override, and restart. Configuration edits take effect after restart.

## Dashboard

A read-only web dashboard (React + shadcn/ui, dark theme) shows paper and live results, open positions, signals, per-wallet attribution, settings, and the live log. It runs as its own process, only reads the bot's state files, and updates in real time over Server-Sent Events.

```sh
echo 'DASHBOARD_PASSWORD=choose-a-long-password' >> .env
npm run dashboard:build   # once, and after UI changes
npm run dashboard         # http://127.0.0.1:8787
```

It listens on localhost only. For remote access, keep it on localhost and put a TLS reverse proxy in front (for example Caddy), with `DASHBOARD_TRUST_PROXY=true`; or use an SSH tunnel: `ssh -L 8787:127.0.0.1:8787 your-server`. Sessions last 7 days and end when the dashboard restarts; five wrong passwords lock a client out for 15 minutes. `DASHBOARD_PORT`, `DASHBOARD_HOST`, and `DASHBOARD_STATE_DIR` (read another checkout's state) are optional. For UI development, run `npm run dashboard` and `npm run dashboard:dev` together.

## Commands

```sh
node cli.js help
node cli.js status
node cli.js balance
node cli.js positions
node cli.js screen --mint ADDRESS
node cli.js pool --pool ADDRESS
node cli.js manage --dry-run
node cli.js close --position ADDRESS --dry-run
node cli.js performance
node cli.js paper
```

`screen --mint` is read-only and never deploys. New entries are available only through wallet convergence. Manual close, claim, and swap operations remain available; run `help` for arguments. The CLI no longer writes skills into your home directory.

For a managed daemon:

```sh
npm run pm2:start
npm run pm2:logs
```

## Local state

Wallets, settings, position state, signal checkpoints, decisions, and logs stay local and are ignored by Git. `performance.js` retains closed-position accounting in the existing `lessons.json` file so historical records remain readable; it does not generate LLM lessons or contact HiveMind. Pool history and cooldowns remain in `pool-memory.json`.

A `submitting` attempt left by a restart needs on-chain reconciliation before that mint can be attempted again. Do not erase recovery state to bypass it.

## Validation

```sh
npm test
```

This checks JavaScript syntax, the standalone signal/rule tests, module imports, CLI behavior, and the Meteora PnL path with mocked data. Tests do not submit transactions.

## Legacy archive

The local **`legacy` branch** preserves the complete pre-cleanup snapshot at **`fd835b7`**, including the earlier LLM runtime in its history. The branch was advanced without rewriting any commits. No archive directory is loaded by the new application.

```sh
git show legacy:agent.js
git show legacy:tools/screening.js
git log legacy
```

The archive includes the old prompts/tool catalog, broad scanning, HiveMind and lesson evolution, LPAgent/Meridian relays, top-LPer studies, chart indicators, GMGN enrichment, Discord listener, Claude agent presets, and old setup/CLI. It has not been pushed automatically.
