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

/** Where a result opens: the reader (with ?q= so it highlights the words), or the editor for a draft
 *  that was never published. */
export function resultLink(r: SearchResult, canEdit: boolean, query = '') {
  if (!r.latest_version && canEdit) return `/app/${r.path}/edit`
  return query.trim() ? `/${r.path}?${new URLSearchParams({ q: query.trim() })}` : `/${r.path}`
}
