import { useMemo, useState } from "react"
import type { Snapshot } from "@/lib/types"
import { formatTime, timeAgo } from "@/lib/format"
import { useNow } from "@/hooks/use-now"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Address, EmptyState } from "@/components/common"

type Signal = Snapshot["signals"]["signals"][number]

function outcome(signal: Signal) {
  if (!signal.done) return { label: "screening", variant: "default" as const }
  const r = (signal.reason ?? "").toLowerCase()
  if (r.includes("entered") || r.includes("proposal")) return { label: "entered", variant: "secondary" as const }
  return { label: "skipped", variant: "outline" as const }
}

export function SignalsTable({ signals }: { signals: Snapshot["signals"] }) {
  const now = useNow()
  const [enteredOnly, setEnteredOnly] = useState(false)
  const rows = useMemo(
    () => (enteredOnly ? signals.signals.filter(s => outcome(s).label !== "skipped") : signals.signals),
    [signals.signals, enteredOnly],
  )

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <CardTitle>Convergence signals</CardTitle>
          <CardDescription>
            {signals.monitored} wallets monitored · {signals.signals.length} signals in the last 24h
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="entered-only" checked={enteredOnly} onCheckedChange={setEnteredOnly} />
          <Label htmlFor="entered-only" className="text-xs">Hide skipped</Label>
        </div>
      </CardHeader>
      <CardContent>
        {signals.status !== "ok" ? (
          <EmptyState title="No monitor state yet">Start the bot; signals appear when tracked wallets converge.</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState title="No signals">Waiting for at least two tracked wallets to add liquidity to the same token.</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Token</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="text-right">Wallets</TableHead>
                <TableHead className="text-right">Deposited</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(s => {
                const o = outcome(s)
                return (
                  <TableRow key={`${s.mint}-${s.createdAt}`}>
                    <TableCell className="text-xs text-muted-foreground" title={formatTime(s.createdAt)}>{timeAgo(s.createdAt, now)}</TableCell>
                    <TableCell><Address value={s.mint} kind="token" /></TableCell>
                    <TableCell><Badge variant={o.variant}>{o.label}</Badge></TableCell>
                    <TableCell className="max-w-80 truncate text-xs" title={s.reason ?? ""}>{s.reason ?? "—"}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{s.wallets.length}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{s.depositSol.toFixed(2)} SOL</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
