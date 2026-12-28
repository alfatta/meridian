import type { ReactNode } from "react"
import { TriangleAlert } from "lucide-react"
import type { Snapshot } from "@/lib/types"
import { formatPct, formatSignedSol, formatSol, pnlTone } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

function Kpi({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: string }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className={cn("text-2xl tabular-nums", tone)}>{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent className="text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  )
}

export function KpiCards({ paper }: { paper: Snapshot["paper"] }) {
  const { balance, edge } = paper
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Paper equity" value={formatSol(balance?.equity_sol, 3)} hint={`start ${paper.start_sol} SOL · free ${formatSol(balance?.available_sol, 3)}`} />
        <Kpi label="Realized PnL" value={formatSignedSol(balance?.realized_sol)} tone={pnlTone(balance?.realized_sol)} hint="SOL, closed paper trades" />
        <Kpi label="Expected value / trade" value={formatPct(edge?.ev_pct)} tone={pnlTone(edge?.ev_pct)} hint={edge ? `${edge.sample} trades` : "no closed trades yet"} />
        <Kpi label="Win rate" value={edge ? `${edge.win_rate_pct.toFixed(0)}%` : "—"} hint={edge?.breakeven_win_rate_pct != null ? `breakeven ${edge.breakeven_win_rate_pct.toFixed(0)}%` : undefined} />
        <Kpi label="Payoff ratio" value={edge?.payoff_ratio != null ? edge.payoff_ratio.toFixed(2) : "—"} hint={edge ? `avg win ${formatPct(edge.avg_win_pct)} · avg loss ${formatPct(edge.avg_loss_pct)}` : undefined} />
      </div>
      {edge?.warning && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          <TriangleAlert className="size-4 shrink-0" />
          <span>{edge.warning}. Worst loss {formatPct(edge.worst_loss_pct)}.</span>
        </div>
      )}
    </div>
  )
}
