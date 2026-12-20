import type { MenuItem, MenuType, Restaurant } from '../data/types'
import { formatUsd } from '../lib/money'
import { useAnalytics } from './AnalyticsProvider'
import { useCart } from './CartProvider'

export function MenuItemCard({
  item,
  restaurant,
  menuType,
}: {
  item: MenuItem
  restaurant: Restaurant
  menuType: MenuType
}) {
  const { addItem } = useCart()
  const { track } = useAnalytics()

  return (
    <li>
      <article className="menu-item">
        <div className="menu-item__media">
          <img
            src={item.image}
            alt={item.imageAlt}
            width={112}
            height={112}
            loading="lazy"
          />
        </div>
        <div>
          <h3 className="menu-item__name">{item.name}</h3>
          <p className="menu-item__desc">{item.description}</p>
          {item.serves &&
          !/feeds about|serves about/i.test(item.description) ? (
            <p className="menu-item__desc">Serves about {item.serves}.</p>
          ) : null}
          <p className="menu-item__price">{formatUsd(item.priceCents)}</p>
        </div>
        <div className="menu-item__actions">
          <button
            type="button"
            className="btn btn--small"
            onClick={(event) => {
              addItem({
                restaurantId: restaurant.id,
                restaurantName: restaurant.name,
                itemId: item.id,
                menuType,
                name: item.name,
                priceCents: item.priceCents,
                image: item.image,
                quantity: 1,
              })
              track(event.currentTarget, 'add_to_cart', {
                restaurant_id: restaurant.id,
                item_id: item.id,
                menu_type: menuType,
                quantity: 1,
              })
            }}
          >
            Add
          </button>
        </div>
      </article>
    </li>
  )
}
