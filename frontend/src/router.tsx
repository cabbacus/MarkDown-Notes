import { createBrowserRouter, Navigate } from 'react-router'
import { RedirectIfAuthed, RequireAdmin, RequireAuth } from './components/guards'
import AppLayout from './layouts/AppLayout'
import ChangePassword from './pages/app/ChangePassword'
import ClientDetail from './pages/app/ClientDetail'
import Clients from './pages/app/Clients'
import Dashboard from './pages/app/Dashboard'
import ProjectDetail from './pages/app/ProjectDetail'
import Team from './pages/app/Team'
import AcceptInvite from './pages/auth/AcceptInvite'
import ForgotPassword from './pages/auth/ForgotPassword'
import Login from './pages/auth/Login'
import ResetPassword from './pages/auth/ResetPassword'
import NotFound from './pages/NotFound'
import ReaderPlaceholder from './pages/reader/ReaderPlaceholder'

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
  {
    path: '/app',
    element: <RequireAuth><AppLayout /></RequireAuth>,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'account/password', element: <ChangePassword /> },
      { path: 'team', element: <RequireAdmin><Team /></RequireAdmin> },
      { path: 'clients', element: <Clients /> },
      { path: 'clients/:clientSlug', element: <ClientDetail /> },
      { path: ':clientSlug/:projectSlug', element: <ProjectDetail /> },
    ],
  },
  // Reader: /:client/:project/:doc[/v1.1] (built in step 6)
  { path: '/:clientSlug/:projectSlug?/:docSlug?/:version?', element: <ReaderPlaceholder /> },
  { path: '*', element: <NotFound /> },
])
