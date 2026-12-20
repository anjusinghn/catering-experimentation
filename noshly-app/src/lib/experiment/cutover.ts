/**
 * Production cutover guard for the redesigned storefront.
 * Local development still follows the active pointer so v1 remains testable.
 * The production Worker enrolls and attributes only the configured storefront
 * version, even if a stale KV read still returns catering-menu v1.
 *
 * Do not statically import cloudflare:workers here. Standalone tsx scripts load
 * this module, and Node's ESM loader cannot resolve the cloudflare: scheme.
 */
import { isDevelopmentRuntime } from '../runtime'

/** Default matches the published redesigned storefront version. */
export const PRODUCTION_STOREFRONT_VERSION = 2

export function parseProductionStorefrontVersion(raw: unknown): number | null {
  if (raw == null || raw === '') return PRODUCTION_STOREFRONT_VERSION
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isInteger(value) || value < 1) return null
  return value
}

async function readConfiguredProductionStorefrontVersion(): Promise<unknown> {
  try {
    const workers = await import('cloudflare:workers')
    return (workers.env as { PRODUCTION_STOREFRONT_VERSION?: unknown })
      .PRODUCTION_STOREFRONT_VERSION
  } catch {
    return undefined
  }
}

export async function configuredProductionStorefrontVersion(): Promise<
  number | null
> {
  return parseProductionStorefrontVersion(
    await readConfiguredProductionStorefrontVersion(),
  )
}

export function productionEnrollmentVersionFor(isDev: boolean): number | null {
  if (isDev) return null
  return PRODUCTION_STOREFRONT_VERSION
}

export async function productionEnrollmentVersion(): Promise<number | null> {
  if (isDevelopmentRuntime()) return null
  // Invalid production config must not reopen older storefront versions.
  return (await configuredProductionStorefrontVersion()) ?? -1
}

export function enrollmentVersionMatches(
  pointerVersion: number,
  requiredVersion: number | null,
): boolean {
  return requiredVersion === null || pointerVersion === requiredVersion
}

export async function pointerAllowsStorefrontEnrollment(
  pointerVersion: number,
): Promise<boolean> {
  return enrollmentVersionMatches(
    pointerVersion,
    await productionEnrollmentVersion(),
  )
}

export function productionWriteVersionAllowed(
  assignmentVersion: number,
  requiredVersion: number | null,
): boolean {
  return requiredVersion === null || assignmentVersion === requiredVersion
}
