import { useMemo, useState } from "react"
import type { PaperClosed } from "@/lib/types"
import { formatDuration, formatSignedSol, formatTime, pnlTone } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useSorted } from "@/hooks/use-sorted"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Address, EmptyState, Pnl } from "@/components/common"
import { SortHead } from "@/components/sort-head"

const ALL = "all"
// Group free-text reasons ("Stop loss: PnL ...", "trailing TP (peak 4%)") into filterable buckets.
const reasonGroup = (reason: string) => reason.toLowerCase().replace(/[:(].*$/, "").trim()

const accessors = {
  closed: (t: PaperClosed) => t.closed_at,
  pnl: (t: PaperClosed) => t.pnl_pct,
  sol: (t: PaperClosed) => t.pnl_sol,
  held: (t: PaperClosed) => t.minutes_held,
  peak: (t: PaperClosed) => t.peak_pnl_pct,
}

export function TradesTable({ trades }: { trades: PaperClosed[] }) {
  const [query, setQuery] = useState("")
  const [reason, setReason] = useState(ALL)
  const reasons = useMemo(() => [...new Set(trades.map(t => reasonGroup(t.close_reason)))].sort(), [trades])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return trades.filter(t =>
      (reason === ALL || reasonGroup(t.close_reason) === reason) &&
      (!q || t.pair.toLowerCase().includes(q) || t.mint.toLowerCase().includes(q) || t.wallets.some(w => w.toLowerCase().includes(q))))
  }, [trades, query, reason])
  const { sorted, sort, toggle } = useSorted(filtered, accessors, { key: "closed", dir: "desc" })
  const totalSol = filtered.reduce((s, t) => s + t.pnl_sol, 0)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Closed paper trades</CardTitle>
        <CardDescription>
          {filtered.length} of {trades.length} trades · <span className={cn("tabular-nums", pnlTone(totalSol))}>{formatSignedSol(totalSol)} SOL</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Input placeholder="Search pair, mint or wallet…" value={query} onChange={e => setQuery(e.target.value)} className="max-w-xs" />
          <Select value={reason} onValueChange={setReason}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All exit reasons</SelectItem>
              {reasons.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {sorted.length === 0 ? (
          <EmptyState title={trades.length ? "No trades match the filters" : "No closed trades yet"} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <SortHead id="closed" sort={sort} onSort={toggle}>Closed</SortHead>
                <TableHead>Pair</TableHead>
                <SortHead id="pnl" sort={sort} onSort={toggle} className="text-right">PnL</SortHead>
                <SortHead id="sol" sort={sort} onSort={toggle} className="text-right">SOL</SortHead>
                <SortHead id="peak" sort={sort} onSort={toggle} className="text-right">Peak</SortHead>
                <SortHead id="held" sort={sort} onSort={toggle} className="text-right">Held</SortHead>
                <TableHead>Exit</TableHead>
                <TableHead className="text-right">Wallets</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map(t => (
                <TableRow key={t.id}>
                  <TableCell className="text-xs text-muted-foreground">{formatTime(t.closed_at)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{t.pair}</span>
                      <Address value={t.mint} kind="token" />
                    </div>
                  </TableCell>
                  <TableCell className="text-right"><Pnl value={t.pnl_pct} /></TableCell>
                  <TableCell className={cn("text-right tabular-nums text-xs", pnlTone(t.pnl_sol))}>{formatSignedSol(t.pnl_sol)}</TableCell>
                  <TableCell className="text-right"><Pnl value={t.peak_pnl_pct} className="text-xs" /></TableCell>
                  <TableCell className="text-right text-xs">{formatDuration(t.minutes_held)}</TableCell>
                  <TableCell className="max-w-56 truncate text-xs" title={t.close_reason}>{t.close_reason}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{t.wallets.length}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
