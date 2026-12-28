import { LogOut } from "lucide-react"
import type { ConnectionState, Snapshot } from "@/lib/types"
import { timeAgo } from "@/lib/format"
import { useNow } from "@/hooks/use-now"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LiveDot } from "@/components/common"

const STALE_HEARTBEAT_MS = 3 * 60_000

export function Header({ snapshot, connection, onLogout }: { snapshot: Snapshot | null; connection: ConnectionState; onLogout: () => void }) {
  const now = useNow()
  const shadow = snapshot?.settings.shadowMode !== false
  const daemon = snapshot?.daemon
  const heartbeatAge = daemon?.lastHeartbeatAt ? now - Date.parse(daemon.lastHeartbeatAt) : null
  const healthy = !!daemon?.running && heartbeatAge != null && heartbeatAge < STALE_HEARTBEAT_MS

  return (
    <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
        <div className="mr-auto flex items-center gap-3">
          <span className="text-base font-semibold tracking-tight">Meridian</span>
          {snapshot && (
            shadow
              ? <Badge variant="secondary">Shadow{snapshot.settings.paperTrading !== false ? " · paper" : ""}</Badge>
              : <Badge variant="destructive">Live</Badge>
          )}
        </div>
        {daemon && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={healthy ? "outline" : "destructive"}>{daemon.running ? "Daemon running" : "Daemon stopped"}</Badge>
            <span>heartbeat {timeAgo(daemon.lastHeartbeatAt, now)}</span>
          </div>
        )}
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <LiveDot state={connection} />
          <span className="capitalize">{connection}</span>
        </div>
        <Button variant="ghost" size="sm" onClick={onLogout}>
          <LogOut /> Log out
        </Button>
      </div>
    </header>
  )
}
