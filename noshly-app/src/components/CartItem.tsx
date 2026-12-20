import { Minus, Plus } from 'lucide-react'
import type { CartLine } from '../data/types'
import { formatUsd } from '../lib/money'
import { useCart } from './CartProvider'

export function CartItem({ line }: { line: CartLine }) {
  const { setQuantity, removeItem } = useCart()

  return (
    <li className="cart-line">
      <div className="cart-line__top">
        <div className="cart-line__thumb">
          <img src={line.image} alt="" width={48} height={48} />
        </div>
        <div>
          <p className="cart-line__name">{line.name}</p>
          <p className="cart-line__meta">
            {line.restaurantName} · {line.menuType} ·{' '}
            {formatUsd(line.priceCents)} each
          </p>
        </div>
      </div>
      <div className="cart-line__row">
        <div className="qty">
          <button
            type="button"
            className="btn btn--secondary btn--icon"
            aria-label={`Decrease quantity of ${line.name}`}
            onClick={() =>
              setQuantity(
                line.restaurantId,
                line.itemId,
                line.menuType,
                line.quantity - 1,
              )
            }
          >
            <Minus size={14} />
          </button>
          <span aria-live="polite">{line.quantity}</span>
          <button
            type="button"
            className="btn btn--secondary btn--icon"
            aria-label={`Increase quantity of ${line.name}`}
            onClick={() =>
              setQuantity(
                line.restaurantId,
                line.itemId,
                line.menuType,
                line.quantity + 1,
              )
            }
          >
            <Plus size={14} />
          </button>
        </div>
        <strong>{formatUsd(line.priceCents * line.quantity)}</strong>
        <button
          type="button"
          className="btn btn--danger btn--small"
          onClick={() =>
            removeItem(line.restaurantId, line.itemId, line.menuType)
          }
        >
          Remove
        </button>
      </div>
    </li>
  )
}
