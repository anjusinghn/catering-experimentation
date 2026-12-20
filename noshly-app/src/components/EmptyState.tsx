import { Link } from '@tanstack/react-router'
import type { PreviewLayout } from '../data/types'

export function EmptyState({
  title,
  message,
  layout,
}: {
  title: string
  message: string
  layout: PreviewLayout
}) {
  return (
    <div className="empty-state">
      <h1>{title}</h1>
      <p>{message}</p>
      <Link to="/" search={{ layout }} className="btn">
        Back to restaurants
      </Link>
    </div>
  )
}
