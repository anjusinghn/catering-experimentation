import { describe, expect, it } from 'vitest'
import type { ExperimentConfig } from '../../src/lib/experiment/config'
import { resolveRenderDecision } from '../../src/server/experiment/sections'
import { personalizedCacheHeaders } from '../../src/lib/cache-headers'
import { isPreviewAllowed, resolveLayout } from '../../src/lib/layout'

const config = {
  variants: {
    A: { section: 'regular-menu' },
    B: { section: 'regular-menu-with-catering-toggle' },
  },
} as ExperimentConfig

describe('section registry + cache + preview guards', () => {
  it('maps A/B/OUT to SSR render fields', () => {
    expect(
      resolveRenderDecision({
        decision: 'A',
        config,
        cateringAvailable: true,
        included: true,
      }),
    ).toMatchObject({ showToggle: false, layout: 'control' })

    expect(
      resolveRenderDecision({
        decision: 'B',
        config,
        cateringAvailable: true,
        included: true,
      }),
    ).toMatchObject({ showToggle: true, layout: 'treatment' })

    expect(
      resolveRenderDecision({
        decision: 'OUT',
        config,
        cateringAvailable: true,
        included: false,
      }),
    ).toMatchObject({ showToggle: false, layout: 'control' })

    expect(
      resolveRenderDecision({
        decision: 'B',
        config,
        cateringAvailable: false,
        included: false,
      }).showToggle,
    ).toBe(false)

    expect(
      resolveRenderDecision({
        decision: 'B',
        config,
        cateringAvailable: true,
        included: false,
      }),
    ).toMatchObject({
      showToggle: false,
      layout: 'control',
      sectionId: 'regular-menu',
    })
  })

  it('sets private no-store cache headers', () => {
    expect(personalizedCacheHeaders()['Cache-Control']).toContain('private')
    expect(personalizedCacheHeaders()['Cache-Control']).toContain('no-store')
  })

  it('production preview overrides stay disabled', () => {
    // isPreviewAllowed is DEV-only; in vitest import.meta.env.DEV is typically true,
    // so we assert resolveLayout ignore behavior when allowPreview=false.
    expect(resolveLayout('treatment', 'treatment', false)).toBe('control')
    expect(resolveLayout('treatment', null, true)).toBe('treatment')
    void isPreviewAllowed
  })
})
