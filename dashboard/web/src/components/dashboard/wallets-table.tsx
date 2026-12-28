import type { Snapshot } from "@/lib/types"
import { formatSignedSol, pnlTone } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useSorted } from "@/hooks/use-sorted"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Address, EmptyState, Pnl } from "@/components/common"
import { SortHead } from "@/components/sort-head"

type Wallet = Snapshot["watchlist"][number]
const MIN_SAMPLE = 5

const accessors = {
  name: (w: Wallet) => w.name.toLowerCase(),
  trades: (w: Wallet) => w.stats?.trades ?? 0,
  ev: (w: Wallet) => w.stats?.edge?.ev_pct,
  win: (w: Wallet) => w.stats?.edge?.win_rate_pct,
  sol: (w: Wallet) => w.stats?.pnl_sol,
}

function verdict(w: Wallet) {
  const edge = w.stats?.edge
  if (!edge || edge.sample < MIN_SAMPLE) return <Badge variant="outline">needs data</Badge>
  return edge.ev_pct > 0 ? <Badge variant="secondary">keep</Badge> : <Badge variant="destructive">review</Badge>
}

export function WalletsTable({ watchlist }: { watchlist: Wallet[] }) {
  const { sorted, sort, toggle } = useSorted(watchlist, accessors, { key: "ev", dir: "desc" })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Watchlist</CardTitle>
        <CardDescription>
          Paper results of the trades each wallet helped trigger. A trade counts for every wallet in its convergence; judge a wallet after at least {MIN_SAMPLE} trades.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {watchlist.length === 0 ? (
          <EmptyState title="No wallets tracked">Add some with: node cli.js wallets add --wallet ADDRESS --name NAME</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <SortHead id="name" sort={sort} onSort={toggle}>Wallet</SortHead>
                <SortHead id="trades" sort={sort} onSort={toggle} className="text-right">Trades</SortHead>
                <SortHead id="win" sort={sort} onSort={toggle} className="text-right">Win rate</SortHead>
                <SortHead id="ev" sort={sort} onSort={toggle} className="text-right">EV / trade</SortHead>
                <SortHead id="sol" sort={sort} onSort={toggle} className="text-right">PnL SOL</SortHead>
                <TableHead className="text-right">Verdict</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map(w => (
                <TableRow key={w.address}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{w.name}</span>
                      <Address value={w.address} />
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{w.stats?.trades ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{w.stats?.edge ? `${w.stats.edge.win_rate_pct.toFixed(0)}%` : "—"}</TableCell>
                  <TableCell className="text-right"><Pnl value={w.stats?.edge?.ev_pct} /></TableCell>
                  <TableCell className={cn("text-right tabular-nums text-xs", pnlTone(w.stats?.pnl_sol))}>{formatSignedSol(w.stats?.pnl_sol)}</TableCell>
                  <TableCell className="text-right">{verdict(w)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
