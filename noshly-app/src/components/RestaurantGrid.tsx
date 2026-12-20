import type { PreviewLayout, Restaurant } from '../data/types'
import { RestaurantCard } from './RestaurantCard'

export function RestaurantGrid({
  restaurants,
  layout,
}: {
  restaurants: Restaurant[]
  layout: PreviewLayout
}) {
  return (
    <ul className="restaurant-grid">
      {restaurants.map((restaurant) => (
        <RestaurantCard
          key={restaurant.id}
          restaurant={restaurant}
          layout={layout}
        />
      ))}
    </ul>
  )
}
