import { useState } from 'react'
import { Link } from 'react-router'
import { useInbox, type InboxFilter, type InboxItem } from '../../api/notes'
import { ago } from '../../lib/time'
import PageHeader from '../../components/PageHeader'
import EmptyState from '../../components/EmptyState'

export function InboxList({ items, compact }: { items: InboxItem[]; compact?: boolean }) {
  return (
    <ol className="list inbox">
      {items.map((t) => (
        <li key={t.id} className={t.unread ? 'unread' : ''}>
          <Link className="list-main plain" to={`/${t.document.path}?note=${t.id}`}>
            <span className="row small muted">
              {t.unread && <span className="unread-dot" title="New" />}
              <span>{t.client.name} / {t.project.name} / <strong className="ink">{t.document.title}</strong> {t.version}</span>
            </span>
            {!compact && (t.section || t.quote || t.image) && (
              <span className="inbox-anchor">
                {t.image && <img className="inbox-thumb" src={t.image} alt="" loading="lazy" width={56} height={42} />}
                <span className="inbox-anchor-text">
                  {t.section && <span className="inbox-section small muted">In {t.section}</span>}
                  {t.anchor_kind === 'image' ? (
                    <span className="note-quote static">{t.quote || 'Image'}</span>
                  ) : t.quote ? (
                    <span className="note-quote static">{t.anchor_kind === 'block' ? t.quote : `“${t.quote}”`}</span>
                  ) : null}
                </span>
              </span>
            )}
            <span className="clamp">
              <strong>{t.last.name}</strong>{t.last.kind === 'client' && <span className="badge">client</span>}: {t.last.body}
            </span>
          </Link>
          <span className="inbox-side">
            {t.waiting_on_team && <span className="badge badge-expired">needs reply</span>}
            {t.status !== 'open' && <span className="badge">{t.status.replace('_', ' ')}</span>}
            {t.visibility === 'internal' && <span className="badge badge-internal">team only</span>}
            <span className="muted small">{ago(t.last_activity_at)}</span>
            {t.reply_count > 0 && <span className="muted small">{t.reply_count} repl{t.reply_count === 1 ? 'y' : 'ies'}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}

export default function Inbox() {
  const [filter, setFilter] = useState<InboxFilter>({ status: 'open' })
  const { data: items = [], isLoading } = useInbox(filter)
  const clients = [...new Map(items.map((i) => [i.client.slug, i.client])).values()]

  return (
    <section>
      <PageHeader title="Inbox" subtitle="Notes and replies across your projects, newest first." />
      <div className="row filters">
        <select aria-label="Status" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="wont_fix">Won't fix</option>
          <option value="outdated">Outdated</option>
          <option value="all">All</option>
        </select>
        <select aria-label="Client" value={filter.client ?? ''} onChange={(e) => setFilter({ ...filter, client: e.target.value || undefined })}>
          <option value="">All clients</option>
          {clients.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          {filter.client && !clients.some((c) => c.slug === filter.client) && <option value={filter.client}>{filter.client}</option>}
        </select>
        <label className="check"><input type="checkbox" checked={!!filter.unread} onChange={(e) => setFilter({ ...filter, unread: e.target.checked })} /> Unread only</label>
        <label className="check"><input type="checkbox" checked={filter.from === 'client'} onChange={(e) => setFilter({ ...filter, from: e.target.checked ? 'client' : undefined })} /> From clients</label>
      </div>
      <div className="card">
        {isLoading ? <p className="muted">Loading…</p> : items.length === 0 ? (
          <EmptyState icon="inbox" title={filter.status === 'open' && !filter.unread && !filter.from && !filter.client ? 'Inbox zero' : 'No notes match these filters'}>
            {filter.status === 'open'
              ? 'When a client leaves a note on a shared document, it shows up here.'
              : 'Try another status or clear the filters.'}
          </EmptyState>
        ) : <InboxList items={items} />}
      </div>
    </section>
  )
}
