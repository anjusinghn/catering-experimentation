import type { MenuItem, MenuType, Restaurant } from '../data/types'
import { MenuItemCard } from './MenuItemCard'

export function MenuSection({
  title,
  items,
  restaurant,
  menuType,
}: {
  title: string
  items: MenuItem[]
  restaurant: Restaurant
  menuType: MenuType
}) {
  return (
    <section className="menu-section" aria-labelledby="menu-heading">
      <h2 id="menu-heading">{title}</h2>
      {items.length === 0 ? (
        <p className="notice">No items in this menu.</p>
      ) : (
        <ul className="menu-list">
          {items.map((item) => (
            <MenuItemCard
              key={item.id}
              item={item}
              restaurant={restaurant}
              menuType={menuType}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
