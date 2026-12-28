import { useMemo, useState } from "react"

export type SortState<K extends string> = { key: K; dir: "asc" | "desc" }

/** Client-side sorting for table rows; nulls always sort last. */
export function useSorted<T, K extends string>(rows: T[], accessors: Record<K, (row: T) => number | string | null | undefined>, initial: SortState<NoInfer<K>>) {
  const [sort, setSort] = useState(initial)

  const sorted = useMemo(() => {
    const get = accessors[sort.key]
    const factor = sort.dir === "asc" ? 1 : -1
    return [...rows].sort((a, b) => {
      const va = get(a), vb = get(b)
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      return (va < vb ? -1 : va > vb ? 1 : 0) * factor
    })
    // accessors are static per table
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort])

  const toggle = (key: K) =>
    setSort(prev => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }))

  return { sorted, sort, toggle }
}
