import type { ReactNode } from 'react'
import { Link } from 'react-router'

export type Crumb = { label: string; to?: string }

export default function PageHeader({ crumbs = [], title, subtitle, actions }: {
  crumbs?: Crumb[]
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="page-header">
      {crumbs.length > 0 && (
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i}>
              {c.to ? <Link to={c.to}>{c.label}</Link> : c.label}
              {i < crumbs.length - 1 && <span className="sep">/</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="page-title-row">
        <h1>{title}</h1>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
      {subtitle && <p className="muted">{subtitle}</p>}
    </div>
  )
}
