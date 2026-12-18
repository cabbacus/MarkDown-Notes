import { useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../../api/auth'
import { useMyProjects, type Project } from '../../api/clients'
import { useInbox } from '../../api/notes'
import EmptyState from '../../components/EmptyState'
import Icon, { type IconName } from '../../components/Icon'
import { ago } from '../../lib/time'
import { InboxList } from './Inbox'

function greeting(now: Date) {
  const h = now.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

function groupByClient(projects: Project[]) {
  const groups = new Map<string, { name: string; slug: string; projects: Project[] }>()
  for (const p of projects) {
    const g = groups.get(p.client_slug) ?? { name: p.client_name, slug: p.client_slug, projects: [] }
    g.projects.push(p)
    groups.set(p.client_slug, g)
  }
  return [...groups.values()]
}

function Action({ to, icon, title, text, primary }: { to: string; icon: IconName; title: string; text: string; primary?: boolean }) {
  return (
    <Link to={to} className={`action-card${primary ? ' primary' : ''}`}>
      <span className="action-icon"><Icon name={icon} size={20} /></span>
      <span className="action-text">
        <strong>{title}</strong>
        <span className="small">{text}</span>
      </span>
      <Icon name="chevron" size={16} className="action-go" />
    </Link>
  )
}

function Attention() {
  const { data: items = [], isLoading } = useInbox({ status: 'open' })
  const waiting = items.filter((i) => i.unread || i.waiting_on_team).slice(0, 5)
  return (
    <div className="card panel">
      <div className="panel-head">
        <h2><Icon name="message" size={18} /> Needs your attention</h2>
        <Link to="/app/inbox" className="small">Open inbox</Link>
      </div>
      {isLoading ? (
        <p className="muted small">Loading…</p>
      ) : waiting.length ? (
        <InboxList items={waiting} compact />
      ) : (
        <EmptyState compact icon="check" title="You're all caught up">
          New client notes and replies will appear here.
        </EmptyState>
      )}
    </div>
  )
}

export default function Dashboard() {
  const { data: me } = useMe()
  const { data: projects = [], isLoading } = useMyProjects()
  const groups = groupByClient(projects)
  const canWrite = !!me && me.role !== 'viewer'
  const first = me?.name?.split(' ')[0]
  const [now] = useState(() => new Date())

  return (
    <section className="dashboard">
      <header className="dash-hero">
        <p className="eyebrow">{now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1>{greeting(now)}{first ? `, ${first}` : ''}</h1>
        <p className="muted">
          {projects.length
            ? `${projects.length} project${projects.length === 1 ? '' : 's'} across ${groups.length} client${groups.length === 1 ? '' : 's'}.`
            : 'Write requirement documents, share them with clients, collect their notes.'}
        </p>
      </header>

      {canWrite && (
        <div className="action-grid">
          <Action to="/app/new" icon="file" title="New document" text="Paste or write Markdown" primary />
          {me?.is_admin && <Action to="/app/clients" icon="building" title="Clients" text="Add a client or project" />}
          <Action to="/app/search" icon="search" title="Search" text="Find text in any document" />
          <Action to="/app/inbox" icon="inbox" title="Inbox" text="Client notes and replies" />
        </div>
      )}

      <div className="dash-grid">
        <div className="dash-main">
          <div className="section-head">
            <h2>Projects</h2>
            {me?.is_admin && <Link to="/app/clients" className="small">Manage clients</Link>}
          </div>
          {isLoading ? (
            <div className="tiles"><div className="tile skeleton" /><div className="tile skeleton" /></div>
          ) : groups.length === 0 ? (
            <div className="card">
              <EmptyState icon="folder" title="No projects yet"
                actions={me?.is_admin && (
                  <>
                    <Link to="/app/new" className="btn btn-primary"><Icon name="plus" size={16} /> Create your first document</Link>
                    <Link to="/app/clients" className="btn">Set up a client</Link>
                  </>
                )}>
                {me?.is_admin
                  ? 'Start a document and create its client and project in the same step, or set up a client first.'
                  : 'An admin needs to add you to a project.'}
              </EmptyState>
            </div>
          ) : (
            groups.map((g) => (
              <div className="client-group" key={g.slug}>
                <div className="client-group-head">
                  <span className="client-mark" aria-hidden="true">{g.name.slice(0, 1).toUpperCase()}</span>
                  <Link to={`/app/clients/${g.slug}`} className="plain client-name">{g.name}</Link>
                  <span className="muted small">{g.projects.length} project{g.projects.length === 1 ? '' : 's'}</span>
                </div>
                <div className="tiles">
                  {g.projects.map((p) => (
                    <Link key={p.id} to={`/app/${p.client_slug}/${p.slug}`} className="tile">
                      <span className="tile-top">
                        <Icon name="folder" size={18} />
                        {p.my_role && <span className="badge">{p.my_role}</span>}
                      </span>
                      <strong>{p.name}</strong>
                      {p.description && <span className="muted small clamp">{p.description}</span>}
                      <span className="muted small tile-foot">Updated {ago(p.updated_at)}</span>
                    </Link>
                  ))}
                  {canWrite && (
                    <Link to={`/app/new?client=${g.slug}`} className="tile tile-add" title={`New document for ${g.name}`}>
                      <Icon name="plus" size={20} />
                      <span>New document</span>
                    </Link>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
        <aside className="dash-side">
          <Attention />
        </aside>
      </div>
    </section>
  )
}
