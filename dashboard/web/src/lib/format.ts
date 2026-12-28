export const shortAddress = (address: string, size = 4) =>
  address.length <= size * 2 + 1 ? address : `${address.slice(0, size)}…${address.slice(-size)}`

export function formatSol(value: number | null | undefined, digits = 4) {
  if (value == null || !Number.isFinite(value)) return "—"
  return `${value.toFixed(digits)} SOL`
}

export function formatSignedSol(value: number | null | undefined, digits = 4) {
  if (value == null || !Number.isFinite(value)) return "—"
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`
}

export function formatPct(value: number | null | undefined, digits = 2, signed = true) {
  if (value == null || !Number.isFinite(value)) return "—"
  return `${signed && value > 0 ? "+" : ""}${value.toFixed(digits)}%`
}

export function formatDuration(minutes: number | null | undefined) {
  if (minutes == null || !Number.isFinite(minutes)) return "—"
  if (minutes < 60) return `${Math.round(minutes)}m`
  const h = Math.floor(minutes / 60)
  return h < 24 ? `${h}h ${Math.round(minutes % 60)}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}

export function timeAgo(at: number | string | null | undefined, now = Date.now()) {
  if (at == null) return "—"
  const ms = now - (typeof at === "string" ? Date.parse(at) : at)
  if (!Number.isFinite(ms)) return "—"
  if (ms < 5_000) return "just now"
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`
  return `${formatDuration(ms / 60_000)} ago`
}

export const formatTime = (at: number | string) =>
  new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })

export const pnlTone = (value: number | null | undefined) =>
  value == null || value === 0 ? "text-muted-foreground" : value > 0 ? "text-emerald-400" : "text-rose-400"
