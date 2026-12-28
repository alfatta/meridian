import type { Snapshot } from "@/lib/types"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

const GROUPS: { title: string; keys: [string, string, string?][] }[] = [
  { title: "Trigger", keys: [["walletThreshold", "Wallets to converge"], ["walletWindowSec", "Window", "s"]] },
  { title: "Sizing", keys: [["maxPositions", "Max positions"], ["deployAmountSol", "Min deploy", "SOL"], ["maxDeployAmount", "Max deploy", "SOL"], ["positionSizePct", "Size of balance"], ["paperBalanceSol", "Paper balance", "SOL"]] },
  { title: "Strategy", keys: [["strategy", "Shape"], ["minBinsBelow", "Min bins"], ["maxBinsBelow", "Max bins"]] },
  { title: "Exits", keys: [["stopLossPct", "Stop loss", "%"], ["takeProfitPct", "Take profit", "%"], ["trailingTakeProfit", "Trailing TP"], ["trailingTriggerPct", "Trailing trigger", "%"], ["trailingDropPct", "Trailing drop", "%"], ["outOfRangeWaitMinutes", "OOR wait", "min"], ["minFeePerTvl24h", "Min fee/TVL 24h", "%"], ["maxPositionAgeMinutes", "Stale after", "min"], ["stopLossCooldownHours", "SL cooldown", "h"]] },
]

function display(value: unknown, unit?: string) {
  if (value === undefined) return <span className="text-muted-foreground">default</span>
  if (value === null) return <span className="text-muted-foreground">off</span>
  if (typeof value === "boolean") return value ? "on" : "off"
  return `${value}${unit ? ` ${unit}` : ""}`
}

export function SettingsCard({ settings }: { settings: Snapshot["settings"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>From user-config.json (read-only here). Change them with the Telegram /menu or by editing the file, then restart the bot.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {GROUPS.map(group => (
          <div key={group.title} className="flex flex-col gap-2">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{group.title}</p>
            <dl className="flex flex-col gap-1.5 text-sm">
              {group.keys.map(([key, label, unit]) => (
                <div key={key} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{display(settings[key], unit)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
