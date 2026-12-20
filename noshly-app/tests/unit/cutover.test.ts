import { afterEach, describe, expect, it } from 'vitest'
import { env as workerEnv } from '../mocks/cloudflare-workers'
import {
  PRODUCTION_STOREFRONT_VERSION,
  configuredProductionStorefrontVersion,
  enrollmentVersionMatches,
  parseProductionStorefrontVersion,
  productionEnrollmentVersion,
  productionEnrollmentVersionFor,
  productionWriteVersionAllowed,
} from '../../src/lib/experiment/cutover'

describe('production storefront cutover guard', () => {
  afterEach(() => {
    delete workerEnv.PRODUCTION_STOREFRONT_VERSION
  })

  it('allows any pointer version when no production requirement is set', () => {
    expect(enrollmentVersionMatches(1, null)).toBe(true)
    expect(enrollmentVersionMatches(2, null)).toBe(true)
  })

  it('refuses v1 enrollment on the redesigned production storefront', () => {
    expect(PRODUCTION_STOREFRONT_VERSION).toBe(2)
    expect(enrollmentVersionMatches(1, PRODUCTION_STOREFRONT_VERSION)).toBe(false)
    expect(enrollmentVersionMatches(2, PRODUCTION_STOREFRONT_VERSION)).toBe(true)
  })

  it('requires the configured storefront version when development mode is off', () => {
    expect(productionEnrollmentVersionFor(true)).toBeNull()
    expect(productionEnrollmentVersionFor(false)).toBe(2)
  })

  it('defaults to the published redesigned storefront version', () => {
    expect(parseProductionStorefrontVersion(undefined)).toBe(
      PRODUCTION_STOREFRONT_VERSION,
    )
    expect(parseProductionStorefrontVersion('')).toBe(PRODUCTION_STOREFRONT_VERSION)
  })

  it('accepts a validated positive integer', () => {
    expect(parseProductionStorefrontVersion('2')).toBe(2)
    expect(parseProductionStorefrontVersion(3)).toBe(3)
  })

  it('rejects invalid configured values', () => {
    expect(parseProductionStorefrontVersion('0')).toBeNull()
    expect(parseProductionStorefrontVersion('v2')).toBeNull()
    expect(parseProductionStorefrontVersion(1.5)).toBeNull()
  })

  it('keeps the Vitest development runtime free of a production version requirement', async () => {
    expect(await productionEnrollmentVersion()).toBeNull()
  })

  it('fails closed when the configured production version is invalid', async () => {
    workerEnv.PRODUCTION_STOREFRONT_VERSION = 'nope'
    expect(await configuredProductionStorefrontVersion()).toBeNull()
  })

  it('refuses v1 write attribution on the redesigned production storefront', () => {
    expect(productionWriteVersionAllowed(1, PRODUCTION_STOREFRONT_VERSION)).toBe(
      false,
    )
    expect(productionWriteVersionAllowed(2, PRODUCTION_STOREFRONT_VERSION)).toBe(
      true,
    )
    expect(productionWriteVersionAllowed(1, null)).toBe(true)
  })
})
