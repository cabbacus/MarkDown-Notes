import { lazy, Suspense, type ReactNode } from 'react'

// Heavy pages (CodeMirror, Markdown renderer) load on demand.
// Kept out of router.tsx so that file only exports the router (React Fast Refresh needs
// component modules to export components only).
export const DocumentEditor = lazy(() => import('./pages/app/DocumentEditor'))
export const Reader = lazy(() => import('./pages/reader/Reader'))
export const ShareOpen = lazy(() => import('./pages/ShareOpen'))
export const NewDocument = lazy(() => import('./pages/app/NewDocument'))

export function Loading({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="center-page muted">Loading…</div>}>{children}</Suspense>
}
