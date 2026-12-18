import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { RedirectIfAuthed, RequireAdmin, RequireAuth } from './components/guards'
import AppLayout from './layouts/AppLayout'
import Account from './pages/app/Account'
import ChangePassword from './pages/app/ChangePassword'
import ClientDetail from './pages/app/ClientDetail'
import Clients from './pages/app/Clients'
import Dashboard from './pages/app/Dashboard'
import Inbox from './pages/app/Inbox'
import ProjectDetail from './pages/app/ProjectDetail'
import Search from './pages/app/Search'
import Team from './pages/app/Team'
import AcceptInvite from './pages/auth/AcceptInvite'
import ForgotPassword from './pages/auth/ForgotPassword'
import Login from './pages/auth/Login'
import ResetPassword from './pages/auth/ResetPassword'
import NotFound from './pages/NotFound'

// Heavy pages (CodeMirror, Markdown renderer) load on demand.
const DocumentEditor = lazy(() => import('./pages/app/DocumentEditor'))
const Reader = lazy(() => import('./pages/reader/Reader'))
const ShareOpen = lazy(() => import('./pages/ShareOpen'))
const NewDocument = lazy(() => import('./pages/app/NewDocument'))
const Loading = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={<div className="center-page muted">Loading…</div>}>{children}</Suspense>
)

// Route map follows spec §12: team area under /app, reader URLs at the root.
// Reserved first segments (can't be client slugs): app, api, admin, login, logout,
// invite, reset, forgot-password, s, static, staticfiles, media, assets, health,
// backend, frontend, scripts, doc, tmp, logs (server folders, blocked by .htaccess).
export const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/app" replace /> },
  { path: '/login', element: <RedirectIfAuthed><Login /></RedirectIfAuthed> },
  { path: '/forgot-password', element: <ForgotPassword /> },
  { path: '/reset/:uid/:token', element: <ResetPassword /> },
  { path: '/invite/:token', element: <AcceptInvite /> },
  { path: '/s/:token', element: <Loading><ShareOpen /></Loading> },
  {
    path: '/app',
    element: <RequireAuth><AppLayout /></RequireAuth>,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'new', element: <Loading><NewDocument /></Loading> },
      { path: 'account', element: <Account /> },
      { path: 'account/password', element: <ChangePassword /> },
      { path: 'search', element: <Search /> },
      { path: 'team', element: <RequireAdmin><Team /></RequireAdmin> },
      { path: 'clients', element: <Clients /> },
      { path: 'inbox', element: <Inbox /> },
      { path: 'clients/:clientSlug', element: <ClientDetail /> },
      { path: ':clientSlug/:projectSlug', element: <ProjectDetail /> },
    ],
  },
  // Full-screen editor, outside the app layout.
  { path: '/app/:clientSlug/:projectSlug/:docSlug/edit', element: <RequireAuth><Loading><DocumentEditor /></Loading></RequireAuth> },
  // Reader: /:client/:project/:doc[/v1.1]. Team login or a client share link (checked by the API).
  { path: '/:clientSlug/:projectSlug/:docSlug/diff/:range', element: <Loading><Reader /></Loading> },
  { path: '/:clientSlug/:projectSlug?/:docSlug?/:version?', element: <Loading><Reader /></Loading> },
  { path: '*', element: <NotFound /> },
])
