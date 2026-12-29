import { Link } from 'react-router'
import type { SearchResult } from '../api/documents'
import { resultLink } from '../lib/search'

export default function SearchResults({ results, loading, canEdit, showProject, onNavigate, query }: {
  results: SearchResult[] | undefined
  loading: boolean
  canEdit: boolean
  showProject?: boolean
  onNavigate?: () => void
  query?: string // highlighted in the document that opens
}) {
  if (!results) return loading ? <p className="muted small">Searching…</p> : null
  if (results.length === 0) return <p className="muted small">Nothing found.</p>
  return (
    <ul className="search-results">
      {results.map((r) => (
        <li key={r.path}>
          <Link className="plain" to={resultLink(r, canEdit, query)} onClick={onNavigate}>
            <strong>{r.title}</strong>
            {!r.latest_version && <span className="badge"> draft</span>}
            {r.in_draft && r.latest_version && <span className="badge"> in draft</span>}
          </Link>
          <div className="muted small">
            {[showProject ? `${r.client.name} / ${r.project.name}` : r.section, r.latest_version].filter(Boolean).join(' · ')}
          </div>
          {r.snippet && (
            <p className="snippet small">
              {r.snippet.before}<mark>{r.snippet.match}</mark>{r.snippet.after}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
