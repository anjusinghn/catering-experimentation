import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import type { MenuType, RestaurantPageData } from '../data/types'
import { useAnalytics, useBindAnalyticsToken } from './AnalyticsProvider'
import { CartSummary, MobileCartBar } from './CartSummary'
import { MenuModeToggle } from './MenuModeToggle'
import { MenuSection } from './MenuSection'
import { RestaurantHero } from './RestaurantHero'

export function RestaurantDetail({ data }: { data: RestaurantPageData }) {
  const [menuMode, setMenuMode] = useState<MenuType>('regular')
  const effectiveMode: MenuType = data.showToggle ? menuMode : 'regular'
  const items =
    effectiveMode === 'catering' ? data.menus.catering : data.menus.regular
  useBindAnalyticsToken(data.experiment.contextToken)
  const { track } = useAnalytics()
  const rootRef = useRef<HTMLDivElement>(null)
  const tracked = useRef(false)

  useEffect(() => {
    if (tracked.current || !rootRef.current) return
    tracked.current = true
    track(rootRef.current, 'section_rendered', {
      restaurant_id: data.restaurant.id,
      section_id: data.experiment.sectionId,
      decision: data.experiment.decision,
      enrollment: data.experiment.enrollment,
    })
    track(rootRef.current, 'menu_viewed', {
      restaurant_id: data.restaurant.id,
      menu_type: 'regular',
    })
  }, [data, track])

  return (
    <div className="page" ref={rootRef}>
      <p className="breadcrumb">
        <Link
          to="/"
          search={{ layout: data.layout }}
        >
          Restaurants
        </Link>
        <span aria-hidden="true"> / </span>
        <span>{data.restaurant.name}</span>
      </p>

      <RestaurantHero restaurant={data.restaurant} />

      {data.showToggle ? (
        <MenuModeToggle
          value={menuMode}
          onChange={setMenuMode}
          restaurantId={data.restaurant.id}
        />
      ) : null}

      <div className="resto-layout">
        <MenuSection
          title={effectiveMode === 'catering' ? 'Catering menu' : 'Regular menu'}
          items={items}
          restaurant={data.restaurant}
          menuType={effectiveMode}
        />
        <CartSummary
          layout={data.layout}
          restaurantId={data.restaurant.id}
        />
      </div>

      <MobileCartBar layout={data.layout} />
    </div>
  )
}

