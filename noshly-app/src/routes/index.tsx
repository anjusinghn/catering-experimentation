import { Link, createFileRoute } from '@tanstack/react-router'
import { useBindAnalyticsToken } from '../components/AnalyticsProvider'
import { RestaurantGrid } from '../components/RestaurantGrid'
import { BRAND } from '../data/catalog'
import { validateAppSearch } from '../lib/search'
import { browseRestaurants, CUISINE_FILTERS } from '../lib/storefront-browse'
import {
  fetchRestaurants,
  fetchStorefrontDecision,
} from '../server/catalog'
import type { PreviewLayout } from '../data/types'
import type { StorefrontCuisine, StorefrontSort } from '../lib/search'

export const Route = createFileRoute('/')({
  validateSearch: validateAppSearch,
  preload: false,
  loaderDeps: ({ search }) => ({
    searchLayout: search.layout,
  }),
  loader: async ({ deps, preload }) => {
    const [restaurants, decision] = await Promise.all([
      fetchRestaurants(),
      fetchStorefrontDecision({
        data: {
          searchLayout: deps.searchLayout ?? null,
          committed: !preload,
        },
      }),
    ])
    return {
      restaurants,
      layout: decision.layout,
      experiment: decision.experiment,
    }
  },
  component: HomePage,
  head: () => ({
    meta: [{ title: `${BRAND.name} — Restaurants near you` }],
  }),
})

const PROMOS = [
  {
    restaurantId: 'resto-harbor-bowl',
    title: 'Rice bowls for lunch',
    subtitle: 'Harbor Bowl',
    image: '/images/menu/hb-reg-spicy-tofu.jpg',
    tone: 'warm',
  },
  {
    restaurantId: 'resto-nonna-flame',
    title: 'Pizza and pasta tonight',
    subtitle: 'Nonna Flame',
    image: '/images/menu/nf-reg-margherita.jpg',
    tone: 'green',
  },
  {
    restaurantId: 'resto-green-spoon',
    title: 'Something lighter nearby',
    subtitle: 'Green Spoon Café',
    image: '/images/menu/gs-reg-harvest-bowl.jpg',
    tone: 'sand',
  },
] as const

function homeSearch(
  layout: PreviewLayout,
  next: {
    q?: string
    cuisine?: StorefrontCuisine | 'all'
    sort?: StorefrontSort
  },
) {
  return {
    layout,
    ...(next.q ? { q: next.q } : {}),
    ...(next.cuisine && next.cuisine !== 'all' ? { cuisine: next.cuisine } : {}),
    ...(next.sort && next.sort !== 'featured' ? { sort: next.sort } : {}),
  }
}

function HomePage() {
  const { restaurants, layout, experiment } = Route.useLoaderData()
  useBindAnalyticsToken(experiment.contextToken)
  const { q, cuisine, sort } = Route.useSearch()
  const visible = browseRestaurants({ restaurants, q, cuisine, sort })
  const activeCuisine = cuisine ?? 'all'
  const activeSort = sort ?? 'featured'

  return (
    <div className="page page--home">
      <nav className="category-row" aria-label="Cuisine categories">
        {CUISINE_FILTERS.map((filter) => {
          const pressed = activeCuisine === filter.id
          return (
            <Link
              key={filter.id}
              to="/"
              search={homeSearch(layout, { q, cuisine: filter.id, sort })}
              className={pressed ? 'category-chip is-active' : 'category-chip'}
              aria-current={pressed ? 'page' : undefined}
            >
              <img src={filter.icon} alt="" width={44} height={44} />
              <span>{filter.label}</span>
            </Link>
          )
        })}
      </nav>

      <ul className="promo-row" aria-label="Featured restaurants">
        {PROMOS.map((promo) => (
          <li key={promo.restaurantId}>
            <Link
              to="/restaurant/$restaurantId"
              params={{ restaurantId: promo.restaurantId }}
              search={{ layout }}
              className={`promo-card promo-card--${promo.tone}`}
            >
              <span className="promo-card__copy">
                <span className="promo-card__title">{promo.title}</span>
                <span className="promo-card__sub">{promo.subtitle}</span>
                <span className="promo-card__cta">Order now</span>
              </span>
              <img src={promo.image} alt="" width={112} height={112} />
            </Link>
          </li>
        ))}
      </ul>

      <div className="browse-toolbar">
        <h1 id="home-heading">
          {q ? `Results for “${q}”` : 'Restaurants nearby'}
        </h1>
        <div className="sort-row" role="group" aria-label="Sort restaurants">
          {(
            [
              ['featured', 'Featured'],
              ['rating', 'Top rated'],
              ['eta', 'Fastest'],
              ['name', 'Name'],
            ] as const
          ).map(([value, label]) => (
            <Link
              key={value}
              to="/"
              search={homeSearch(layout, { q, cuisine, sort: value })}
              className={activeSort === value ? 'sort-chip is-active' : 'sort-chip'}
              aria-current={activeSort === value ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="empty-browse">No restaurants match that search.</p>
      ) : (
        <RestaurantGrid restaurants={visible} layout={layout} />
      )}
    </div>
  )
}
