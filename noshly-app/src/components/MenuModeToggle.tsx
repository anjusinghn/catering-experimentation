import type { MenuType } from '../data/types'
import { useAnalytics } from './AnalyticsProvider'

export function MenuModeToggle({
  value,
  onChange,
  restaurantId,
}: {
  value: MenuType
  onChange: (next: MenuType) => void
  restaurantId?: string
}) {
  const { track } = useAnalytics()

  return (
    <div className="mode-toggle">
      <p className="visually-hidden" id="mode-label">
        Menu mode
      </p>
      <div
        className="segmented"
        role="radiogroup"
        aria-labelledby="mode-label"
      >
        <label>
          <input
            type="radio"
            name="menu-mode"
            value="regular"
            checked={value === 'regular'}
            onChange={() => onChange('regular')}
          />
          <span>Regular</span>
        </label>
        <label>
          <input
            type="radio"
            name="menu-mode"
            value="catering"
            checked={value === 'catering'}
            onChange={(event) => {
              onChange('catering')
              track(event.currentTarget, 'catering_selected', {
                restaurant_id: restaurantId,
                menu_type: 'catering',
              })
            }}
          />
          <span>Catering</span>
        </label>
      </div>
    </div>
  )
}
