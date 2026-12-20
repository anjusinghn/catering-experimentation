import { createFileRoute } from '@tanstack/react-router'
import { validateAnalyticsBatch } from '../../lib/analytics/schema'
import { persistAnalyticsBatch } from '../../server/events/persist'
import { tryGetExperimentEnv } from '../../server/experiment/env'
import { resolveIngestCounterVersionId } from '../../server/ingest/attribution'
import { incrementIngestCounter } from '../../server/ingest/counters'

export async function handleEventsPost(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 })
  }

  const validated = validateAnalyticsBatch(body)
  if (!validated.ok) {
    const env = tryGetExperimentEnv()
    if (env) {
      const versionId = await resolveIngestCounterVersionId(
        env,
        request.headers.get('cookie'),
      )
      await incrementIngestCounter(env.DB, versionId, 'rejected_events')
    }
    return Response.json({ error: 'validation_failed' }, { status: validated.status })
  }

  const result = await persistAnalyticsBatch(
    validated.batch,
    request.headers.get('cookie'),
  )
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status })
  }

  return Response.json({
    ok: true,
    acked_event_ids: result.acked_event_ids,
    duplicate_event_ids: result.duplicate_event_ids,
    skipped_preview: result.skipped_preview,
  })
}

export const Route = createFileRoute('/api/events')({
  server: {
    handlers: {
      POST: async ({ request }) => handleEventsPost(request),
    },
  },
})
