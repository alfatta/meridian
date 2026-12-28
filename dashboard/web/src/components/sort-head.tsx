import type { ReactNode } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { cn } from "@/lib/utils"
import type { SortState } from "@/hooks/use-sorted"
import { TableHead } from "@/components/ui/table"

export function SortHead<K extends string>({ id, sort, onSort, children, className }: { id: K; sort: SortState<K>; onSort: (id: K) => void; children: ReactNode; className?: string }) {
  const active = sort.key === id
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown
  return (
    <TableHead className={className} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(id)} className={cn("inline-flex items-center gap-1 hover:text-foreground", !active && "text-muted-foreground")}>
        {children}
        <Icon className="size-3" />
      </button>
    </TableHead>
  )
}
