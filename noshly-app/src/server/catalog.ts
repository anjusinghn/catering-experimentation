import { createServerFn } from '@tanstack/react-start'
import {
  getCookie,
  getRequestProtocol,
  setCookie,
  setResponseHeader,
} from '@tanstack/react-start/server'
import {
  getMenus,
  getRestaurant,
  listRestaurants,
  menusForStorefrontPayload,
} from '../data/catalog'
import type {
  ExperimentDecisionView,
  PreviewLayout,
  RestaurantPageData,
} from '../data/types'
import { personalizedCacheHeaders } from '../lib/cache-headers'
import { VISITOR_COOKIE_NAME } from '../lib/experiment/constants'
import {
  issueAssignmentContextToken,
  verifyVisitorCookieValue,
} from '../lib/experiment/visitor-identity'
import { productionEnrollmentVersion } from '../lib/experiment/cutover'
import { resolveAssignmentForVisitorWrite } from './experiment/db'
import {
  LAYOUT_COOKIE,
  isPreviewAllowed,
  parseLayout,
  resolveLayout,
} from '../lib/layout'
import {
  applyVisitorCookie,
  decideExperimentExperience,
} from './experiment/decide'
import { tryGetExperimentEnv } from './experiment/env'

function toView(
  enrollment: ExperimentDecisionView['enrollment'],
  extra: Partial<ExperimentDecisionView> = {},
): ExperimentDecisionView {
  return {
    enrollment,
    visitorId: null,
    decision: null,
    sectionId: 'regular-menu',
    assignmentId: null,
    inclusionId: null,
    experimentVersionId: null,
    diagnostic: null,
    contextToken: null,
    ...extra,
  }
}

function applyPersonalizedHeaders(): void {
  const headers = personalizedCacheHeaders()
  for (const [name, value] of Object.entries(headers)) {
    setResponseHeader(name, value)
  }
}

function isSecureRequest(): boolean {
  try {
    return getRequestProtocol({ xForwardedProto: true }) === 'https'
  } catch {
    return false
  }
}

/**
 * Dev layout preview is active only when the DevelopmentPreviewBar cookie is set.
 * Ordinary `?layout=` values copied into Link search from SSR decisions must NOT
 * disable real local experiment enrollment.
 */
function wantsDevLayoutPreview(): boolean {
  if (!isPreviewAllowed()) return false
  return Boolean(parseLayout(getCookie(LAYOUT_COOKIE)))
}

export const fetchRestaurants = createServerFn({ method: 'GET' }).handler(
  async () => {
    return listRestaurants()
  },
)

export const fetchPreviewLayout = createServerFn({ method: 'GET' })
  .validator((data: { searchLayout?: string | null }) => data)
  .handler(async ({ data }): Promise<PreviewLayout> => {
    const allowPreview = isPreviewAllowed()
    const cookieLayout = allowPreview ? getCookie(LAYOUT_COOKIE) : undefined
    return resolveLayout(data.searchLayout, cookieLayout, allowPreview)
  })

export const fetchRestaurantPage = createServerFn({ method: 'GET' })
  .validator(
    (data: {
      restaurantId: string
      searchLayout?: string | null
      /** False during speculative preload — no enrollment side effects. */
      committed?: boolean
    }) => data,
  )
  .handler(async ({ data }): Promise<RestaurantPageData | null> => {
    const restaurant = getRestaurant(data.restaurantId)
    const menus = getMenus(data.restaurantId)
    if (!restaurant || !menus) return null

    const committed = data.committed !== false
    applyPersonalizedHeaders()

    // Development layout preview path — isolated from real assignment.
    if (wantsDevLayoutPreview()) {
      const cookieLayout = getCookie(LAYOUT_COOKIE)
      const layout = resolveLayout(data.searchLayout, cookieLayout, true)
      const showToggle = layout === 'treatment' && restaurant.cateringAvailable
      return {
        restaurant,
        menus: menusForStorefrontPayload(menus, showToggle),
        layout,
        showToggle,
        experiment: toView('preview', {
          diagnostic: 'development_layout_preview',
          sectionId:
            showToggle
              ? 'regular-menu-with-catering-toggle'
              : 'regular-menu',
        }),
      }
    }

    const env = tryGetExperimentEnv()
    if (!env) {
      // Bindings/secrets missing → ordinary storefront, explicitly unenrolled.
      return {
        restaurant,
        menus: menusForStorefrontPayload(menus, false),
        layout: 'control',
        showToggle: false,
        experiment: toView('unavailable', {
          diagnostic: 'missing_experiment_bindings',
        }),
      }
    }

    const decision = await decideExperimentExperience({
      env,
      committed,
      restaurantId: restaurant.id,
      cateringAvailable: restaurant.cateringAvailable,
      rawVisitorCookie: getCookie(VISITOR_COOKIE_NAME),
      isSecure: isSecureRequest(),
    })

    applyVisitorCookie(decision, setCookie)

    return {
      restaurant,
      menus: menusForStorefrontPayload(menus, decision.showToggle),
      layout: decision.layout,
      showToggle: decision.showToggle,
      experiment: {
        enrollment: decision.enrollment,
        visitorId: null,
        decision: decision.decision,
        sectionId: decision.sectionId,
        assignmentId: null,
        inclusionId: decision.inclusionId,
        experimentVersionId: decision.experimentVersionId,
        diagnostic: decision.diagnostic,
        contextToken: decision.contextToken,
      },
    }
  })

/** Home / candidate storefront navigation — buckets without restaurant inclusion. */
export const fetchStorefrontDecision = createServerFn({ method: 'GET' })
  .validator(
    (data: {
      searchLayout?: string | null
      committed?: boolean
    }) => data,
  )
  .handler(async ({ data }) => {
    applyPersonalizedHeaders()

    if (wantsDevLayoutPreview()) {
      const cookieLayout = getCookie(LAYOUT_COOKIE)
      const layout = resolveLayout(data.searchLayout, cookieLayout, true)
      return {
        layout,
        experiment: toView('preview', {
          diagnostic: 'development_layout_preview',
        }),
      }
    }

    const env = tryGetExperimentEnv()
    if (!env) {
      return {
        layout: 'control' as const,
        experiment: toView('unavailable', {
          diagnostic: 'missing_experiment_bindings',
        }),
      }
    }

    const committed = data.committed !== false
    const decision = await decideExperimentExperience({
      env,
      committed,
      restaurantId: null,
      cateringAvailable: false,
      rawVisitorCookie: getCookie(VISITOR_COOKIE_NAME),
      isSecure: isSecureRequest(),
    })
    applyVisitorCookie(decision, setCookie)

    return {
      layout: decision.layout,
      experiment: {
        enrollment: decision.enrollment,
        visitorId: null,
        decision: decision.decision,
        sectionId: decision.sectionId,
        assignmentId: null,
        inclusionId: decision.inclusionId,
        experimentVersionId: decision.experimentVersionId,
        diagnostic: decision.diagnostic,
        contextToken: decision.contextToken,
      } satisfies ExperimentDecisionView,
    }
  })

/** Issue a context token for an already assigned visitor. Does not enroll. */
export const fetchAnalyticsContext = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ contextToken: string | null }> => {
    const env = tryGetExperimentEnv()
    if (!env) return { contextToken: null }
    const verified = await verifyVisitorCookieValue(
      env.VISITOR_SIGNING_SECRET,
      getCookie(VISITOR_COOKIE_NAME),
    )
    if (!verified) return { contextToken: null }
    const assignment = await resolveAssignmentForVisitorWrite(
      env.DB,
      verified.visitorId,
      Date.now(),
      await productionEnrollmentVersion(),
    )
    if (!assignment) return { contextToken: null }
    const contextToken = await issueAssignmentContextToken(
      env.VISITOR_SIGNING_SECRET,
      {
        visitor_id: verified.visitorId,
        assignment_id: assignment.id,
        experiment_version_id: assignment.experiment_version_id,
        decision: assignment.decision,
      },
    )
    return { contextToken }
  },
)
