import type { PreviewLayout } from '../data/types'
import { isDevelopmentRuntime } from './runtime'

export const LAYOUT_COOKIE = 'noshly_dev_layout'
export const LAYOUT_STORAGE_KEY = 'noshly.devLayout'

/** Production always serves the ordinary control storefront. */
export const PRODUCTION_DEFAULT_LAYOUT: PreviewLayout = 'control'

export function parseLayout(value: unknown): PreviewLayout | null {
  if (value === 'control' || value === 'a' || value === 'A') return 'control'
  if (value === 'treatment' || value === 'b' || value === 'B') return 'treatment'
  return null
}

/**
 * Resolve A/B preview layout.
 * In production (`allowPreview=false`), query params and cookies are ignored
 * so public visitors cannot opt into treatment.
 */
export function resolveLayout(
  searchLayout: unknown,
  cookieLayout: unknown,
  allowPreview: boolean,
): PreviewLayout {
  if (!allowPreview) {
    return PRODUCTION_DEFAULT_LAYOUT
  }
  return (
    parseLayout(searchLayout) ??
    parseLayout(cookieLayout) ??
    PRODUCTION_DEFAULT_LAYOUT
  )
}

/** Preview chrome is development-only. Query flags never unlock it. */
export function shouldShowDevPreviewBar(isDev: boolean): boolean {
  return isDev
}

export function isPreviewAllowed(): boolean {
  return isDevelopmentRuntime()
}
