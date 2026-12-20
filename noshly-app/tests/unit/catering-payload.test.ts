import { describe, expect, it } from 'vitest'
import { getMenus, menusForStorefrontPayload } from '../../src/data/catalog'

describe('storefront catering payloads', () => {
  it('keeps catering items only when the catering toggle is shown', () => {
    const menus = getMenus('resto-harbor-bowl')
    expect(menus?.catering.some((item) => item.id === 'hb-cat-tofu-tray')).toBe(
      true,
    )
    const treatment = menusForStorefrontPayload(menus!, true)
    const control = menusForStorefrontPayload(menus!, false)
    expect(treatment.catering.map((item) => item.id)).toContain('hb-cat-tofu-tray')
    expect(control.catering).toEqual([])
    expect(control.regular.map((item) => item.id)).toContain('hb-reg-spicy-tofu')
  })
})
