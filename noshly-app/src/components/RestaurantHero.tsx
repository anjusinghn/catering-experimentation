import { Clock, Star } from 'lucide-react'
import type { Restaurant } from '../data/types'

export function RestaurantHero({ restaurant }: { restaurant: Restaurant }) {
  return (
    <section className="resto-hero" aria-labelledby="resto-title">
      <div className="resto-hero__media">
        <img
          src={restaurant.coverImage}
          alt={restaurant.coverAlt}
          width={640}
          height={420}
        />
      </div>
      <div className="resto-hero__body">
        <h1 id="resto-title">{restaurant.name}</h1>
        <p className="resto-hero__meta">
          <span>{restaurant.cuisine}</span>
          <span>{restaurant.priceLevel}</span>
          <span>
            <Star size={14} aria-hidden="true" />
            {restaurant.rating.toFixed(1)}
          </span>
          <span>
            <Clock size={14} aria-hidden="true" />
            {restaurant.etaMinutes} min
          </span>
        </p>
        <p className="muted">{restaurant.description}</p>
      </div>
    </section>
  )
}
