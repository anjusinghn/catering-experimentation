import { Link, useRouterState, useSearch } from '@tanstack/react-router'
import { MapPin, Search, ShoppingBag } from 'lucide-react'
import { BRAND } from '../data/catalog'
import { useCart } from './CartProvider'
import type { PreviewLayout } from '../data/types'

export function Header({ layout }: { layout: PreviewLayout }) {
  const { itemCount } = useCart()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const search = useSearch({ strict: false }) as {
    q?: string
    cuisine?: string
    sort?: string
  }
  const onReports = pathname.startsWith('/reports')

  return (
    <header className="site-header">
      <div className={onReports ? 'site-header__inner' : 'site-header__inner site-header__inner--storefront'}>
        <Link
          to="/"
          search={{ layout }}
          className="brand"
          aria-label={`${BRAND.name} home`}
        >
          <span className="brand__name">
            Nosh<span>ly</span>
          </span>
        </Link>

        {onReports ? (
          <Link to="/" search={{ layout }} className="header-storefront">
            Storefront
          </Link>
        ) : (
          <>
            <p className="location-pill">
              <MapPin size={15} aria-hidden="true" />
              Bayport
            </p>
            <form className="header-search" role="search" action="/" method="get">
              <Search size={16} aria-hidden="true" />
              <label htmlFor="header-search" className="visually-hidden">
                Search restaurants or dishes
              </label>
              <input
                id="header-search"
                type="search"
                name="q"
                placeholder="Search restaurants or dishes"
                defaultValue={search.q ?? ''}
                autoComplete="off"
              />
              {layout ? <input type="hidden" name="layout" value={layout} /> : null}
              {search.cuisine ? (
                <input type="hidden" name="cuisine" value={search.cuisine} />
              ) : null}
              {search.sort ? (
                <input type="hidden" name="sort" value={search.sort} />
              ) : null}
            </form>
            <nav className="header-nav" aria-label="Primary">
              <Link
                to="/reports/$version"
                params={{ version: '1' }}
                search={{ view: 'results', page: 1 }}
              >
                Experiment Lab
              </Link>
            </nav>
            <Link
              to="/checkout"
              search={{ layout }}
              className="cart-chip"
              aria-label={`Cart, ${itemCount} item${itemCount === 1 ? '' : 's'}`}
            >
              <ShoppingBag size={18} aria-hidden="true" />
              <span className="cart-chip__label">Cart</span>
              <span className="cart-chip__count" aria-live="polite">
                {itemCount}
              </span>
            </Link>
          </>
        )}
      </div>
    </header>
  )
}
