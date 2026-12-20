import { createFileRoute } from '@tanstack/react-router'
import { VISITOR_COOKIE_NAME } from '../../lib/experiment/constants'
import { verifyVisitorCookieValue } from '../../lib/experiment/visitor-identity'
import { tryGetExperimentEnv } from '../../server/experiment/env'
import { readCookieHeader } from '../../server/http/cookies'
import { createAuthoritativeOrderForVisitor } from '../../server/orders/create'
import { parseCreateOrderRequest } from '../../server/orders/validate'

function publicOrder(order: {
  id: string
  createdAt: string
  customer: { name: string; address: string; phone: string }
  lines: unknown
  subtotalCents: number
  paymentNote: string
  status: string
}) {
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

export async function handleOrdersPost(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 })
  }

  const parsed = parseCreateOrderRequest(body)
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 })
  }

  const env = tryGetExperimentEnv()
  if (!env) {
    return Response.json({ error: 'storage_unavailable' }, { status: 503 })
  }

  const verified = await verifyVisitorCookieValue(
    env.VISITOR_SIGNING_SECRET,
    readCookieHeader(request.headers.get('cookie'), VISITOR_COOKIE_NAME),
  )
  if (!verified) {
    return Response.json(
      { error: 'missing_or_invalid_visitor_cookie' },
      { status: 401 },
    )
  }

  const result = await createAuthoritativeOrderForVisitor(
    verified.visitorId,
    parsed.request,
    null,
  )
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status })
  }

  return Response.json({
    ok: true,
    replayed: result.replayed,
    order: publicOrder(result.order),
  })
}

export const Route = createFileRoute('/api/orders')({
  server: {
    handlers: {
      POST: async ({ request }) => handleOrdersPost(request),
    },
  },
})
