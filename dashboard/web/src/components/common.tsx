import { useState, type ReactNode } from "react"
import { Check, Copy, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatPct, pnlTone, shortAddress } from "@/lib/format"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export function Pnl({ value, className, digits = 2 }: { value: number | null | undefined; className?: string; digits?: number }) {
  return <span className={cn("tabular-nums", pnlTone(value), className)}>{formatPct(value, digits)}</span>
}

/** Shortened address with copy-to-clipboard and a Solscan link. */
export function Address({ value, kind = "account", label }: { value: string; kind?: "account" | "token"; label?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" onClick={copy} className="inline-flex items-center gap-1 hover:text-foreground">
            {label ?? shortAddress(value)}
            {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3 opacity-50" />}
          </button>
        </TooltipTrigger>
        <TooltipContent className="font-mono">{value}</TooltipContent>
      </Tooltip>
      <a href={`https://solscan.io/${kind}/${value}`} target="_blank" rel="noreferrer" className="opacity-50 hover:opacity-100" aria-label="Open in Solscan">
        <ExternalLink className="size-3" />
      </a>
    </span>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children && <p className="max-w-md text-xs text-muted-foreground">{children}</p>}
    </div>
  )
}

export function LiveDot({ state }: { state: "live" | "connecting" | "offline" }) {
  const color = state === "live" ? "bg-emerald-400" : state === "connecting" ? "bg-amber-400" : "bg-rose-500"
  return (
    <span className="relative flex size-2">
      {state === "live" && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", color)} />}
      <span className={cn("relative inline-flex size-2 rounded-full", color)} />
    </span>
  )
}
