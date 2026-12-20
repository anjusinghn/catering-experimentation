import { Link } from '@tanstack/react-router'
import { Clock, Star } from 'lucide-react'
import type { PreviewLayout, Restaurant } from '../data/types'

export function RestaurantCard({
  restaurant,
  layout,
}: {
  restaurant: Restaurant
  layout: PreviewLayout
}) {
  return (
    <li>
      <article className="restaurant-card">
        <Link
          to="/restaurant/$restaurantId"
          params={{ restaurantId: restaurant.id }}
          search={{ layout }}
          className="restaurant-card__media"
          aria-label={`Open ${restaurant.name}`}
        >
          <img
            src={restaurant.coverImage}
            alt={restaurant.coverAlt}
            width={640}
            height={400}
            loading="lazy"
          />
        </Link>
        <div className="restaurant-card__body">
          <h3 className="restaurant-card__title">
            <Link
              to="/restaurant/$restaurantId"
              params={{ restaurantId: restaurant.id }}
              search={{ layout }}
            >
              {restaurant.name}
            </Link>
          </h3>
          <p className="restaurant-card__meta">
            {restaurant.cuisine} · {restaurant.priceLevel}
          </p>
          <p className="restaurant-card__meta restaurant-card__stats">
            <span>
              <Star size={13} aria-hidden="true" />
              {restaurant.rating.toFixed(1)}
            </span>
            <span>
              <Clock size={13} aria-hidden="true" />
              {restaurant.etaMinutes} min
            </span>
          </p>
        </div>
      </article>
    </li>
  )
}
