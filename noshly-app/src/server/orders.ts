import { createServerFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import type { PersistedOrder } from '../data/types'
import { VISITOR_COOKIE_NAME } from '../lib/experiment/constants'
import { verifyVisitorCookieValue } from '../lib/experiment/visitor-identity'
import { tryGetExperimentEnv } from './experiment/env'
import { fetchOrderForVisitor } from './orders/create'
import type { PersistedOrderView } from './orders/types'

/** Browser confirmation payload. Visitor identity stays server-side. */
export function toPublicPersistedOrder(order: PersistedOrderView): PersistedOrder {
  return {
    id: order.id,
    createdAt: order.createdAt,
    customer: order.customer,
    lines: order.lines,
    subtotalCents: order.subtotalCents,
    paymentNote: order.paymentNote,
    status: order.status,
  }
}

export const fetchPersistedOrder = createServerFn({ method: 'GET' })
  .validator((data: { orderId: string }) => data)
  .handler(async ({ data }): Promise<PersistedOrder | null> => {
    const env = tryGetExperimentEnv()
    if (!env) return null
    const verified = await verifyVisitorCookieValue(
      env.VISITOR_SIGNING_SECRET,
      getCookie(VISITOR_COOKIE_NAME),
    )
    if (!verified) return null
    const order = await fetchOrderForVisitor(data.orderId, verified.visitorId)
    return order ? toPublicPersistedOrder(order) : null
  })
