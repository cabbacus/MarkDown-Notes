import { Link } from 'react-router'
import { useMe } from '../../api/auth'
import { useMyProjects, type Project } from '../../api/clients'

function groupByClient(projects: Project[]) {
  const groups = new Map<string, { name: string; slug: string; projects: Project[] }>()
  for (const p of projects) {
    const g = groups.get(p.client_slug) ?? { name: p.client_name, slug: p.client_slug, projects: [] }
    g.projects.push(p)
    groups.set(p.client_slug, g)
  }
  return [...groups.values()]
}

export default function Dashboard() {
  const { data: me } = useMe()
  const { data: projects = [], isLoading } = useMyProjects()
  const groups = groupByClient(projects)

  return (
    <section>
      <div className="page-title-row">
        <h1>Welcome{me?.name ? `, ${me.name.split(' ')[0]}` : ''}</h1>
        {me?.is_admin && <Link to="/app/clients" className="btn">Manage clients</Link>}
      </div>
      <p className="muted">Your projects. The notes inbox arrives with client sharing.</p>

      {isLoading ? (
        <p className="muted">Loading…</p>
      ) : groups.length === 0 ? (
        <div className="card empty">
          <h2>No projects yet</h2>
          {me?.is_admin ? (
            <p className="muted">
              Start by <Link to="/app/clients">creating a client</Link>, then add a project for it.
            </p>
          ) : (
            <p className="muted">An admin needs to add you to a project.</p>
          )}
        </div>
      ) : (
        groups.map((g) => (
          <div className="card" key={g.slug}>
            <div className="row spread">
              <h2><Link to={`/app/clients/${g.slug}`} className="plain">{g.name}</Link></h2>
              <span className="muted small">{g.projects.length} project{g.projects.length === 1 ? '' : 's'}</span>
            </div>
            <div className="tiles">
              {g.projects.map((p) => (
                <Link key={p.id} to={`/app/${p.client_slug}/${p.slug}`} className="tile">
                  <strong>{p.name}</strong>
                  {p.description && <span className="muted small clamp">{p.description}</span>}
                  <span className="badge">{p.my_role}</span>
                </Link>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  )
}
