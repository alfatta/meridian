// Shapes produced by dashboard/snapshot.js.

export type Edge = {
  sample: number
  win_rate_pct: number
  avg_win_pct: number
  avg_loss_pct: number
  payoff_ratio: number | null
  ev_pct: number
  ev_usd: number | null
  worst_loss_pct: number
  breakeven_win_rate_pct: number | null
  warning: string | null
}

export type PaperOpen = {
  id: string
  pair: string
  mint: string
  pool: string
  opened_at: number
  amount_sol: number
  shape: string
  bins_below: number
  entry_price: number
  wallets: string[]
  price: number | null
  pnl_pct: number | null
  net_sol: number | null
  in_range: boolean | null
  active_bin: number | null
  peak_pnl_pct: number
  trailing_active: boolean
  fees_sol: number
  marked_at: number | null
}

export type PaperClosed = {
  id: string
  mint: string
  pool: string
  pair: string
  opened_at: number
  closed_at: number
  minutes_held: number
  amount_sol: number
  shape: string
  bins_below: number
  entry_price: number
  exit_price: number | null
  fees_sol: number
  costs_sol: number
  pnl_sol: number
  pnl_pct: number
  pnl_usd: number | null
  peak_pnl_pct: number
  close_reason: string
  wallets: string[]
}

export type WalletStats = { trades: number; pnl_sol: number; edge: Edge | null }

export type Snapshot = {
  generatedAt: number
  configStatus: "ok" | "missing" | "error"
  settings: Record<string, string | number | boolean | null>
  daemon: { running: boolean; pid: number | null; lastHeartbeatAt: string | null; lastHeartbeat: string | null }
  paper: {
    status: "ok" | "missing" | "error"
    error: string | null
    start_sol: number
    balance: { realized_sol: number; locked_sol: number; available_sol: number; equity_sol: number } | null
    edge: Edge | null
    open: PaperOpen[]
    closed: PaperClosed[]
    equity: { at: number; balance: number; pnl_pct: number; pair: string }[]
    wallets: Record<string, WalletStats>
  }
  signals: {
    status: "ok" | "missing" | "error"
    monitored: number
    pending?: number
    signals: {
      mint: string
      createdAt: number
      deadline: number
      done: boolean
      reason: string | null
      closedAt: number | null
      wallets: string[]
      depositSol: number
    }[]
    attempts: {
      mint: string
      at: number
      pool: string
      status: string
      failures: number
      amountSol: number | null
      paper: string | null
      wallets: string[]
    }[]
  }
  live: {
    status: "ok" | "missing" | "error"
    edge: Edge | null
    recent: { pool_name: string; pnl_pct: number; pnl_usd: number; close_reason: string; minutes_held: number; recorded_at: string }[]
  }
  watchlist: { name: string; address: string; category: string | null; addedAt: string | null; stats: WalletStats | null }[]
}

export type LogLine = { at: string | null; category: string; message: string }

export type ConnectionState = "connecting" | "live" | "offline"
