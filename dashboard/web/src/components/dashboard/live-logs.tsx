import { useEffect, useMemo, useRef, useState } from "react"
import { Pause, Play } from "lucide-react"
import type { LogLine } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const ALL = "all"

function tone(category: string) {
  if (category.includes("error")) return "text-rose-400"
  if (category.includes("warn")) return "text-amber-300"
  if (category.startsWith("paper")) return "text-sky-300"
  if (category === "entry" || category === "close" || category === "poll") return "text-emerald-300"
  return "text-muted-foreground"
}

export function LiveLogs({ logs }: { logs: LogLine[] }) {
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState(ALL)
  const [paused, setPaused] = useState(false)
  const [frozen, setFrozen] = useState<LogLine[]>([])
  const bottom = useRef<HTMLDivElement>(null)

  const source = paused ? frozen : logs
  const categories = useMemo(() => [...new Set(logs.map(l => l.category))].sort(), [logs])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return source.filter(l => (category === ALL || l.category === category) && (!q || l.message.toLowerCase().includes(q)))
  }, [source, query, category])

  useEffect(() => {
    if (!paused) bottom.current?.scrollIntoView({ block: "nearest" })
  }, [visible, paused])

  const togglePause = () => {
    if (!paused) setFrozen(logs)
    setPaused(p => !p)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Live log</CardTitle>
        <CardDescription>Today's daemon log, streamed as it is written. API keys are redacted.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Input placeholder="Filter messages…" value={query} onChange={e => setQuery(e.target.value)} className="max-w-xs" />
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All categories</SelectItem>
              {categories.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={togglePause} className="ml-auto">
            {paused ? <><Play /> Resume</> : <><Pause /> Pause</>}
          </Button>
        </div>
        <div className="h-[28rem] overflow-y-auto rounded-lg border bg-black/40 p-3 font-mono text-xs leading-relaxed">
          {visible.length === 0 && <p className="text-muted-foreground">No log lines yet.</p>}
          {visible.map((l, i) => (
            <div key={i} className="flex gap-3">
              <span className="shrink-0 text-muted-foreground/60">{l.at ? l.at.slice(11, 19) : ""}</span>
              <span className={cn("w-24 shrink-0 truncate", tone(l.category))}>{l.category}</span>
              <span className="break-all text-foreground/90">{l.message}</span>
            </div>
          ))}
          <div ref={bottom} />
        </div>
      </CardContent>
    </Card>
  )
}
