import { useNavigate } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import type { PreviewLayout } from '../data/types'
import { useAnalytics } from './AnalyticsProvider'
import { useCart } from './CartProvider'

function createIdempotencyKey(): string {
  return crypto.randomUUID()
}

export function CheckoutForm({ layout }: { layout: PreviewLayout }) {
  const { cart, clear, ready } = useCart()
  const navigate = useNavigate()
  const { track } = useAnalytics()
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const idempotencyRef = useState(() => createIdempotencyKey())[0]

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    const name = String(formData.get('name') || '').trim()
    const address = String(formData.get('address') || '').trim()
    const phone = String(formData.get('phone') || '').trim()

    const nextErrors: Record<string, string> = {}
    if (!name) nextErrors.name = 'Name is required.'
    if (!address) nextErrors.address = 'Delivery address is required.'
    if (!phone) nextErrors.phone = 'Phone is required.'
    if (!cart.lines.length) nextErrors.cart = 'Your cart is empty.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setSubmitting(true)
    track(form, 'checkout_started', {
      layout,
      quantity: cart.lines.reduce((s, l) => s + l.quantity, 0),
    })

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          idempotency_key: idempotencyRef,
          customer: { name, address, phone },
          lines: cart.lines.map((line) => ({
            restaurantId: line.restaurantId,
            itemId: line.itemId,
            menuType: line.menuType,
            quantity: line.quantity,
            // Client prices ignored server-side.
            priceCents: line.priceCents,
            name: line.name,
          })),
        }),
      })
      const body = (await res.json()) as {
        ok?: boolean
        error?: string
        order?: { id: string }
      }
      if (!res.ok || !body.order?.id) {
        setErrors({
          form:
            body.error === 'storage_unavailable'
              ? 'Ordering is temporarily unavailable. Your cart was kept.'
              : 'Could not place the simulated order. Try again.',
        })
        setSubmitting(false)
        return
      }

      clear()
      await navigate({
        to: '/confirmation/$orderId',
        params: { orderId: body.order.id },
        search: { layout },
      })
    } catch {
      setErrors({ form: 'Could not place the simulated order. Try again.' })
      setSubmitting(false)
    }
  }

  return (
    <form className="form-grid" onSubmit={onSubmit} noValidate>
      <p className="notice">
        This is a simulated checkout. No payment is taken.
      </p>

      <label>
        Name
        <input
          name="name"
          type="text"
          autoComplete="name"
          required
          placeholder="Alex Rivera"
          defaultValue="Alex Rivera"
        />
        {errors.name ? <p className="field-error">{errors.name}</p> : null}
      </label>

      <label>
        Delivery address
        <input
          name="address"
          type="text"
          autoComplete="street-address"
          required
          placeholder="12 Harbor Lane, Bayport"
          defaultValue="12 Harbor Lane, Bayport"
        />
        {errors.address ? (
          <p className="field-error">{errors.address}</p>
        ) : null}
      </label>

      <label>
        Phone
        <input
          name="phone"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          required
          placeholder="555-0100"
          defaultValue="555-0100"
        />
        {errors.phone ? <p className="field-error">{errors.phone}</p> : null}
      </label>

      <label>
        Payment note
        <input
          name="paymentNote"
          type="text"
          value="Simulated — no charge"
          readOnly
        />
      </label>

      {errors.cart ? <p className="field-error">{errors.cart}</p> : null}
      {errors.form ? <p className="field-error">{errors.form}</p> : null}

      <button
        className="btn btn--block"
        type="submit"
        disabled={submitting || !ready || cart.lines.length === 0}
      >
        {submitting ? 'Placing order…' : 'Place simulated order'}
      </button>
    </form>
  )
}
