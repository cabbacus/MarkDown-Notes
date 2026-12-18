import { useEffect, useState } from 'react'
import type { SearchResult } from '../api/documents'

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Where a result opens: the reader, or the editor for a draft that was never published. */
export function resultLink(r: SearchResult, canEdit: boolean) {
  return !r.latest_version && canEdit ? `/app/${r.path}/edit` : `/${r.path}`
}
