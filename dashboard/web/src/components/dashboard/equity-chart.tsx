import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import type { Snapshot } from "@/lib/types"
import { formatTime } from "@/lib/format"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { EmptyState } from "@/components/common"

const config = { balance: { label: "Balance (SOL)", color: "var(--chart-2)" } } satisfies ChartConfig

export function EquityChart({ paper }: { paper: Snapshot["paper"] }) {
  const data = [{ at: paper.equity[0]?.at ?? Date.now(), balance: paper.start_sol, pair: "start" }, ...paper.equity]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Paper equity</CardTitle>
        <CardDescription>Virtual balance after each closed paper trade</CardDescription>
      </CardHeader>
      <CardContent>
        {paper.equity.length === 0 ? (
          <EmptyState title="No closed paper trades yet">The curve fills in as shadow proposals open and close.</EmptyState>
        ) : (
          <ChartContainer config={config} className="aspect-auto h-64 w-full">
            <AreaChart data={data} margin={{ left: 4, right: 8 }}>
              <defs>
                <linearGradient id="fillBalance" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-balance)" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="var(--color-balance)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="at" tickLine={false} axisLine={false} minTickGap={40} tickFormatter={v => formatTime(v)} />
              <YAxis width={56} tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={v => Number(v).toFixed(2)} />
              <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => `${p?.[0]?.payload?.pair ?? ""} · ${formatTime(p?.[0]?.payload?.at)}`} />} />
              <Area dataKey="balance" type="stepAfter" stroke="var(--color-balance)" fill="url(#fillBalance)" strokeWidth={2} />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  )
}
