import { VISITOR_COOKIE_NAME } from '../../lib/experiment/constants'
import { productionEnrollmentVersion } from '../../lib/experiment/cutover'
import { verifyVisitorCookieValue } from '../../lib/experiment/visitor-identity'
import { resolveAssignmentForVisitorWrite } from '../experiment/db'
import type { NoshlyEnv } from '../experiment/env'
import { readCookieHeader } from '../http/cookies'

/**
 * Attribute an ingest counter only when a signed visitor cookie maps to a D1
 * assignment. Unverified or unenrolled requests stay unattributed (version 0).
 */
export async function resolveIngestCounterVersionId(
  env: NoshlyEnv,
  cookieHeader: string | null,
): Promise<number | null> {
  const verified = await verifyVisitorCookieValue(
    env.VISITOR_SIGNING_SECRET,
    readCookieHeader(cookieHeader, VISITOR_COOKIE_NAME),
  )
  if (!verified) return null
  const assignment = await resolveAssignmentForVisitorWrite(
    env.DB,
    verified.visitorId,
    Date.now(),
    await productionEnrollmentVersion(),
  )
  return assignment?.experiment_version_id ?? null
}
