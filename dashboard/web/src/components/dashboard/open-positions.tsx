import type { PaperOpen } from "@/lib/types"
import { formatDuration, formatSol, timeAgo } from "@/lib/format"
import { useNow } from "@/hooks/use-now"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Address, EmptyState, Pnl } from "@/components/common"

export function OpenPositions({ positions }: { positions: PaperOpen[] }) {
  const now = useNow()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Open paper positions</CardTitle>
        <CardDescription>Re-priced against live pool data</CardDescription>
      </CardHeader>
      <CardContent>
        {positions.length === 0 ? (
          <EmptyState title="Nothing open">A position opens when tracked wallets converge on a token that passes screening.</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pair</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead className="text-right">PnL</TableHead>
                <TableHead className="text-right">Peak</TableHead>
                <TableHead>Range</TableHead>
                <TableHead className="text-right">Fees</TableHead>
                <TableHead className="text-right">Age</TableHead>
                <TableHead className="text-right">Marked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {positions.map(p => (
                <TableRow key={p.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{p.pair}</span>
                      <Address value={p.pool} />
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatSol(p.amount_sol, 3)}</TableCell>
                  <TableCell className="text-right"><Pnl value={p.pnl_pct} /></TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Pnl value={p.peak_pnl_pct} />
                      {p.trailing_active && <Badge variant="outline">trailing</Badge>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Badge variant={p.in_range === false ? "destructive" : "secondary"}>{p.in_range === false ? "out of range" : "in range"}</Badge>
                      <span className="text-xs text-muted-foreground">bin {p.active_bin ?? "—"} / -{p.bins_below} · {p.shape}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{p.fees_sol.toFixed(5)}</TableCell>
                  <TableCell className="text-right text-xs">{formatDuration((now - p.opened_at) / 60_000)}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">{timeAgo(p.marked_at, now)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
