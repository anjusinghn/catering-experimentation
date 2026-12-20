import { Link } from '@tanstack/react-router'
import type { PreviewLayout } from '../data/types'
import { formatUsd } from '../lib/money'
import { CartItem } from './CartItem'
import { useCart } from './CartProvider'

export function CartSummary({
  layout,
  restaurantId,
  variant = 'panel',
}: {
  layout: PreviewLayout
  restaurantId?: string
  variant?: 'panel' | 'checkout'
}) {
  const { cart, subtotalCents, ready } = useCart()
  const lines = restaurantId
    ? cart.lines.filter((line) => line.restaurantId === restaurantId)
    : cart.lines

  const body =
    !ready ? (
      <p className="muted">Loading cart…</p>
    ) : lines.length === 0 ? (
      <p className="muted">
        {restaurantId
          ? 'Your cart for this restaurant is empty.'
          : 'Your cart is empty.'}
      </p>
    ) : (
      <>
        <ul className="cart-lines">
          {lines.map((line) => (
            <CartItem
              key={`${line.restaurantId}-${line.menuType}-${line.itemId}`}
              line={line}
            />
          ))}
        </ul>
        <div className="cart-subtotal">
          <span>Subtotal</span>
          <span>
            {formatUsd(
              lines.reduce(
                (sum, line) => sum + line.priceCents * line.quantity,
                0,
              ),
            )}
          </span>
        </div>
        {variant === 'panel' ? (
          <Link
            to="/checkout"
            search={{ layout }}
            className="btn btn--block"
          >
            Go to checkout
          </Link>
        ) : (
          <p className="muted">Order total {formatUsd(subtotalCents)}</p>
        )}
      </>
    )

  if (variant === 'checkout') {
    return <div>{body}</div>
  }

  return (
    <aside className="cart-panel desktop-cart" aria-labelledby="cart-heading">
      <h2 id="cart-heading">Your cart</h2>
      {body}
    </aside>
  )
}

export function MobileCartBar({ layout }: { layout: PreviewLayout }) {
  const { itemCount, subtotalCents, ready } = useCart()
  if (!ready || itemCount === 0) return null

  return (
    <Link
      to="/checkout"
      search={{ layout }}
      className="mobile-cart-bar"
    >
      <span>
        {itemCount} item{itemCount === 1 ? '' : 's'}
      </span>
      <strong>{formatUsd(subtotalCents)}</strong>
      <span>Checkout</span>
    </Link>
  )
}
