import type { PreviewLayout } from '../data/types'
import { isPreviewAllowed, parseLayout } from './layout'

export type ReportView = 'results' | 'quality' | 'planner'
export type ReportSource = 'd1' | 'fixture' | 'demo'

export type StorefrontSort = 'featured' | 'rating' | 'eta' | 'name'
export type StorefrontCuisine = 'bowls' | 'italian' | 'salads'

export type AppSearch = {
  /** Honored only in development. Ignored in production builds. */
  layout?: PreviewLayout
  view?: ReportView
  source?: ReportSource
  scenario?: string
  cutoff?: string
  page?: number
  q?: string
  cuisine?: StorefrontCuisine
  sort?: StorefrontSort
}

function parseStorefrontSort(value: unknown): StorefrontSort | undefined {
  if (value === 'featured' || value === 'rating' || value === 'eta' || value === 'name') {
    return value
  }
  return undefined
}

function parseStorefrontCuisine(value: unknown): StorefrontCuisine | undefined {
  if (value === 'bowls' || value === 'italian' || value === 'salads') return value
  return undefined
}

function parseReportView(value: unknown): ReportView | undefined {
  if (value === 'results' || value === 'quality' || value === 'planner') {
    return value
  }
  return undefined
}

function parseReportSource(value: unknown): ReportSource | undefined {
  if (value === 'd1' || value === 'fixture' || value === 'demo') return value
  return undefined
}

/**
 * Accept layout in the URL for local preview tooling.
 * Production loaders/server functions ignore this value entirely.
 * Report query params are preserved in every environment.
 */
export function validateAppSearch(search: Record<string, unknown>): AppSearch {
  const next: AppSearch = {}
  if (isPreviewAllowed()) {
    const layout = parseLayout(search.layout) ?? undefined
    if (layout) next.layout = layout
  }
  const view = parseReportView(search.view)
  if (view) next.view = view
  const source = parseReportSource(search.source)
  if (source) next.source = source
  if (typeof search.scenario === 'string' && search.scenario.length > 0) {
    next.scenario = search.scenario
  }
  if (typeof search.cutoff === 'string' && search.cutoff.length > 0) {
    next.cutoff = search.cutoff
  }
  const page = Number(search.page)
  if (Number.isInteger(page) && page >= 1) next.page = page
  if (typeof search.q === 'string' && search.q.trim().length > 0) {
    next.q = search.q.trim().slice(0, 80)
  }
  const cuisine = parseStorefrontCuisine(search.cuisine)
  if (cuisine) next.cuisine = cuisine
  const sort = parseStorefrontSort(search.sort)
  if (sort) next.sort = sort
  return next
}
