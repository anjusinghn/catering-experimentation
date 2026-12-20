/**
 * Cookie, pointer, and algorithm identifiers used by assignment and persistence.
 */

export const VISITOR_COOKIE_NAME = 'noshly_visitor_v1'
export const VISITOR_COOKIE_PATH = '/'
export const VISITOR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365

/**
 * Concrete assignment implementation id, including message encoding.
 * Frozen configs record hash_algorithm: "hmac-sha256".
 */
export const ALGORITHM_VERSION = 'hmac-sha256-v1'

export const CONFIG_KV_KEY_V1 = 'experiments/catering-menu/v1'
export const CONFIG_KV_KEY_V2 = 'experiments/catering-menu/v2'

/** JSON pointer: { experiment_id, version, status: "active"|"paused", ... } */
export const ACTIVE_POINTER_KV_KEY = 'experiments/catering-menu/active'

/** Supported section ids resolved by the server registry. */
export const SECTION_REGULAR_MENU = 'regular-menu'
export const SECTION_REGULAR_MENU_WITH_TOGGLE =
  'regular-menu-with-catering-toggle'

export const SUPPORTED_SECTIONS = [
  SECTION_REGULAR_MENU,
  SECTION_REGULAR_MENU_WITH_TOGGLE,
] as const

export const SUPPORTED_INCLUSION_RULES = [
  'catering_available_before_treatment_v1',
] as const

export const SUPPORTED_CANDIDATE_RULES = [
  'committed_storefront_navigation_v1',
] as const

/** Lifecycle event names reserved for the server (browser must never emit). */
export const SERVER_LIFECYCLE_EVENTS = [
  'experiment_bucketed',
  'experiment_included',
] as const

export type Decision = 'A' | 'B' | 'OUT'
export type EnrollmentStatus = 'active' | 'paused'

export interface ActivePointer {
  experiment_id: string
  version: number
  status: EnrollmentStatus
  /** ISO or ms; diagnostic only. */
  updated_at: number
  note?: string
}
