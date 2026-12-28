import type { LogLine, Snapshot } from "@/lib/types"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EquityChart } from "./equity-chart"
import { KpiCards } from "./kpi-cards"
import { LiveLogs } from "./live-logs"
import { OpenPositions } from "./open-positions"
import { SettingsCard } from "./settings-card"
import { SignalsTable } from "./signals-table"
import { TradesTable } from "./trades-table"
import { WalletsTable } from "./wallets-table"

function Loading() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <Skeleton className="h-80" />
    </div>
  )
}

export function Dashboard({ snapshot, logs }: { snapshot: Snapshot | null; logs: LogLine[] }) {
  if (!snapshot) return <Loading />
  const { paper } = snapshot
  return (
    <div className="flex flex-col gap-6">
      <KpiCards paper={paper} />
      <Tabs defaultValue="overview" className="gap-4">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="trades">Trades <span className="text-muted-foreground">{paper.closed.length}</span></TabsTrigger>
          <TabsTrigger value="signals">Signals <span className="text-muted-foreground">{snapshot.signals.signals.length}</span></TabsTrigger>
          <TabsTrigger value="wallets">Wallets <span className="text-muted-foreground">{snapshot.watchlist.length}</span></TabsTrigger>
          <TabsTrigger value="logs">Logs</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="flex flex-col gap-4">
          <EquityChart paper={paper} />
          <OpenPositions positions={paper.open} />
        </TabsContent>
        <TabsContent value="trades"><TradesTable trades={paper.closed} /></TabsContent>
        <TabsContent value="signals"><SignalsTable signals={snapshot.signals} /></TabsContent>
        <TabsContent value="wallets"><WalletsTable watchlist={snapshot.watchlist} /></TabsContent>
        <TabsContent value="logs"><LiveLogs logs={logs} /></TabsContent>
        <TabsContent value="settings"><SettingsCard settings={snapshot.settings} /></TabsContent>
      </Tabs>
    </div>
  )
}
