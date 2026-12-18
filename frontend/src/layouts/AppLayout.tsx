import { Link, NavLink, Outlet, useNavigate } from 'react-router'
import { ROLE_LABELS, useLogout, useMe } from '../api/auth'
import { useInboxCount } from '../api/notes'

export default function AppLayout() {
  const { data: me } = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const locked = me?.must_change_password
  const { data: inbox } = useInboxCount(!!me && !locked)
  const unread = inbox?.unread ?? 0

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link to="/app" className="brand">Inkwell</Link>
        {!locked && (
          <nav className="nav">
            <NavLink to="/app" end>Dashboard</NavLink>
            <NavLink to="/app/inbox">Inbox{unread > 0 && <span className="count">{unread}</span>}</NavLink>
            <NavLink to="/app/clients">Clients</NavLink>
            {me?.is_admin && <NavLink to="/app/team">Team</NavLink>}
          </nav>
        )}
        <div className="spacer" />
        {!locked && me && (
          <form className="top-search" role="search" onSubmit={(e) => {
            e.preventDefault()
            const q = new FormData(e.currentTarget).get('q')?.toString().trim()
            if (q) navigate(`/app/search?q=${encodeURIComponent(q)}`)
          }}>
            <input type="search" name="q" placeholder="Search…" aria-label="Search documents" />
          </form>
        )}
        {me && (
          <div className="user-menu">
            <span className="user-name">
              {me.name || me.email} <span className="badge">{ROLE_LABELS[me.role]}</span>
            </span>
            {!locked && <NavLink to="/app/account">Account</NavLink>}
            <button className="btn-link" onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })}>
              Sign out
            </button>
          </div>
        )}
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
