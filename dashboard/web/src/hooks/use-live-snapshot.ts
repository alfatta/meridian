import { useEffect, useState } from "react"
import type { ConnectionState, LogLine, Snapshot } from "@/lib/types"

const MAX_LOG_LINES = 1000

/**
 * Subscribes to /api/stream (Server-Sent Events). EventSource reconnects on
 * its own; a 401 surfaces as `onUnauthorized` so the app can show the login.
 */
export function useLiveSnapshot(onUnauthorized: () => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [logs, setLogs] = useState<LogLine[]>([])
  const [connection, setConnection] = useState<ConnectionState>("connecting")

  useEffect(() => {
    const source = new EventSource("/api/stream")

    source.onopen = () => setConnection("live")
    source.onerror = async () => {
      setConnection("offline")
      const res = await fetch("/api/session").catch(() => null)
      const body = await res?.json().catch(() => null)
      if (body && !body.authenticated) {
        source.close()
        onUnauthorized()
      }
    }
    source.addEventListener("snapshot", e => setSnapshot(JSON.parse((e as MessageEvent).data)))
    source.addEventListener("logs", e => {
      const lines: LogLine[] = JSON.parse((e as MessageEvent).data)
      setLogs(prev => [...prev, ...lines].slice(-MAX_LOG_LINES))
    })

    return () => source.close()
  }, [onUnauthorized])

  return { snapshot, logs, connection }
}
