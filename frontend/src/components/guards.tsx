import type { ReactNode } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { useMe } from '../api/auth'
import { safeNext } from '../lib/url'

export const CHANGE_PASSWORD_PATH = '/app/account/password'

function FullPageMessage({ children }: { children: ReactNode }) {
  return <div className="center-page muted">{children}</div>
}

/** Signed-in team members only. Forces the password change when required. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { data: me, isLoading, isError } = useMe()
  const location = useLocation()

  if (isLoading) return <FullPageMessage>Loading…</FullPageMessage>
  if (isError) return <FullPageMessage>Can't reach the server. Refresh to try again.</FullPageMessage>
  if (!me) {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/login?next=${next}`} replace />
  }
  if (me.must_change_password && location.pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />
  }
  return <>{children}</>
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { data: me } = useMe()
  if (!me?.is_admin) return <Navigate to="/app" replace />
  return <>{children}</>
}

/** For /login etc.: already signed in → go to ?next= (or the app). */
export function RedirectIfAuthed({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe()
  const [params] = useSearchParams()
  if (isLoading) return <FullPageMessage>Loading…</FullPageMessage>
  if (me) return <Navigate to={safeNext(params.get('next'))} replace />
  return <>{children}</>
}
