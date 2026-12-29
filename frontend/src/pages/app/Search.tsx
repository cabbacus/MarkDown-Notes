import { useSearchParams } from 'react-router'
import { useMe } from '../../api/auth'
import { useSearch } from '../../api/documents'
import SearchResults from '../../components/SearchResults'
import { useDebounced } from '../../lib/search'

/** /app/search?q=… — every project you can see, drafts included. */
export default function Search() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const query = useDebounced(q)
  const { data, isFetching } = useSearch(query)
  return (
    <section className="narrow-section">
      <h1>Search</h1>
      <input type="search" className="search-input" placeholder="Search titles and text…" autoFocus value={q}
        aria-label="Search documents" onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })} />
      {query.trim().length >= 2 && (
        <SearchResults results={data?.results} loading={isFetching} canEdit={!!me && me.role !== 'viewer'} showProject query={query} />
      )}
    </section>
  )
}
