import { Link } from '@tanstack/react-router'
import type { PreviewLayout } from '../data/types'

export function ErrorState({
  title,
  message,
  layout,
}: {
  title: string
  message: string
  layout: PreviewLayout
}) {
  return (
    <div className="error-state" role="alert">
      <h1>{title}</h1>
      <p>{message}</p>
      <Link to="/" search={{ layout }} className="btn">
        Back to restaurants
      </Link>
    </div>
  )
}
