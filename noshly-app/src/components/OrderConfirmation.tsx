import { Link } from '@tanstack/react-router'
import { Check } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { PersistedOrder, PreviewLayout } from '../data/types'
import { formatUsd } from '../lib/money'
import { useAnalytics } from './AnalyticsProvider'

export function OrderConfirmation({
  order,
  layout,
}: {
  order: PersistedOrder
  layout: PreviewLayout
}) {
  const { track } = useAnalytics()
  const rootRef = useRef<HTMLElement>(null)
  const sent = useRef(false)

  useEffect(() => {
    if (sent.current || !rootRef.current) return
    sent.current = true
    track(rootRef.current, 'order_confirmation_viewed', {
      order_id: order.id,
      layout,
    })
  }, [layout, order.id, track])

  return (
    <section
      ref={rootRef}
      className="panel confirmation"
      aria-labelledby="confirm-heading"
    >
      <div className="confirmation__icon" aria-hidden="true">
        <Check size={28} />
      </div>
      <h1 id="confirm-heading">Order confirmed (simulated)</h1>
      <p className="muted">
        Thanks, {order.customer.name}. Order <strong>{order.id}</strong> was
        saved. No real charge was made.
      </p>
      <div className="order-summary">
        <p className="muted">Deliver to {order.customer.address}</p>
        <p className="muted">Phone {order.customer.phone}</p>
        <ul className="cart-lines">
          {order.lines.map((line) => (
            <li
              key={`${line.restaurantId}-${line.menuType}-${line.itemId}`}
              className="cart-line"
            >
              <p className="cart-line__name">{line.name}</p>
              <p className="cart-line__meta">
                qty {line.quantity} · {line.menuType}
              </p>
              <p className="cart-line__meta">
                {formatUsd(line.priceCents * line.quantity)}
              </p>
            </li>
          ))}
        </ul>
        <div className="cart-subtotal">
          <span>Total (simulated)</span>
          <span>{formatUsd(order.subtotalCents)}</span>
        </div>
        <p className="notice">{order.paymentNote}</p>
      </div>
      <p style={{ marginTop: '1.5rem' }}>
        <Link to="/" search={{ layout }} className="btn">
          Back to restaurants
        </Link>
      </p>
    </section>
  )
}
