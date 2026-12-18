import type { ReactNode } from 'react'
import Icon, { type IconName } from './Icon'

export default function EmptyState({ icon, title, children, actions, compact }: {
  icon: IconName
  title: string
  children?: ReactNode
  actions?: ReactNode
  compact?: boolean
}) {
  return (
    <div className={`empty-state${compact ? ' compact' : ''}`}>
      <span className="empty-icon"><Icon name={icon} size={compact ? 22 : 26} /></span>
      <h2>{title}</h2>
      {children && <div className="muted empty-text">{children}</div>}
      {actions && <div className="row empty-actions">{actions}</div>}
    </div>
  )
}
