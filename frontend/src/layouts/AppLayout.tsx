import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router'
import { ROLE_LABELS, useLogout, useMe } from '../api/auth'
import { useMyProjects, type Project } from '../api/clients'
import { useInboxCount } from '../api/notes'
import Icon, { type IconName } from '../components/Icon'

const COLLAPSE_KEY = 'inkwell.nav.collapsed'

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

function initials(name: string) {
  const parts = name.trim().split(/[\s@.]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function NavItem({ to, icon, label, end, count, onNavigate }: {
  to: string; icon: IconName; label: string; end?: boolean; count?: number; onNavigate: () => void
}) {
  return (
    <NavLink to={to} end={end} className="nav-item" title={label} onClick={onNavigate}>
      <Icon name={icon} size={19} />
      <span className="nav-label">{label}</span>
      {!!count && <span className="count" aria-label={`${count} unread`}>{count}</span>}
    </NavLink>
  )
}

function ProjectsNav({ projects, onNavigate }: { projects: Project[]; onNavigate: () => void }) {
  const groups = new Map<string, { name: string; slug: string; projects: Project[] }>()
  for (const p of projects) {
    const g = groups.get(p.client_slug) ?? { name: p.client_name, slug: p.client_slug, projects: [] }
    g.projects.push(p)
    groups.set(p.client_slug, g)
  }
  if (!groups.size) return null
  return (
    <div className="nav-projects">
      <div className="nav-heading">Projects</div>
      {[...groups.values()].map((g) => (
        <div key={g.slug} className="nav-client">
          <Link to={`/app/clients/${g.slug}`} className="nav-client-name" onClick={onNavigate}>{g.name}</Link>
          {g.projects.map((p) => (
            <NavLink key={p.id} to={`/app/${p.client_slug}/${p.slug}`} className="nav-project" onClick={onNavigate}>
              <Icon name="folder" size={15} />
              <span>{p.name}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </div>
  )
}

export default function AppLayout() {
  const { data: me } = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const locked = !!me?.must_change_password
  const { data: inbox } = useInboxCount(!!me && !locked)
  const { data: projects = [] } = useMyProjects()
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [mobileOpen, setMobileOpen] = useState(false)
  const close = () => setMobileOpen(false)
  const canWrite = !!me && me.role !== 'viewer'

  function toggleCollapsed() {
    const next = !collapsed
    setCollapsed(next)
    try {
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}${mobileOpen ? ' nav-open' : ''}`}>
      <aside className="side-nav" aria-label="Main navigation">
        <div className="side-top">
          <Link to="/app" className="brand" onClick={close} title="Inkwell">
            <span className="brand-mark" aria-hidden="true" />
            <span className="nav-label">Inkwell</span>
          </Link>
          <button
            type="button"
            className="icon-btn collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <Icon name="panel" size={18} />
          </button>
          <button type="button" className="icon-btn mobile-close" onClick={close} aria-label="Close menu">
            <Icon name="x" size={20} />
          </button>
        </div>

        {!locked && canWrite && (
          <Link to="/app/new" className="btn btn-primary new-doc" title="New document" onClick={close}>
            <Icon name="plus" size={18} />
            <span className="nav-label">New document</span>
          </Link>
        )}

        {!locked && (
          <nav className="nav-main">
            <NavItem to="/app" end icon="home" label="Dashboard" onNavigate={close} />
            <NavItem to="/app/inbox" icon="inbox" label="Inbox" count={inbox?.unread} onNavigate={close} />
            <NavItem to="/app/search" icon="search" label="Search" onNavigate={close} />
            <NavItem to="/app/clients" icon="building" label="Clients" onNavigate={close} />
            {me?.is_admin && <NavItem to="/app/team" icon="users" label="Team" onNavigate={close} />}
          </nav>
        )}

        {!locked && <ProjectsNav projects={projects} onNavigate={close} />}

        {me && (
          <div className="side-bottom">
            <NavLink
              to={locked ? '/app/account/password' : '/app/account'}
              className="nav-item nav-me"
              title={`${me.name || me.email} · Account`}
              onClick={close}
            >
              <span className="avatar" aria-hidden="true">{initials(me.name || me.email)}</span>
              <span className="nav-label me-text">
                <span className="me-name">{me.name || me.email}</span>
                <span className="me-role">{ROLE_LABELS[me.role]}</span>
              </span>
            </NavLink>
            <button
              type="button"
              className="nav-item"
              title="Sign out"
              onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })}
            >
              <Icon name="logout" size={19} />
              <span className="nav-label">Sign out</span>
            </button>
          </div>
        )}
      </aside>
      <div className="nav-scrim" aria-hidden="true" onClick={close} />

      <div className="shell-main">
        <header className="mobile-bar">
          <button type="button" className="icon-btn" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Icon name="menu" size={22} />
          </button>
          <Link to="/app" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            Inkwell
          </Link>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
