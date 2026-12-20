import type { ExperimentConfig } from '../../lib/experiment/config'
import { digestExactBytes, parseAndValidateConfigJson } from '../../lib/experiment/config'
import type { Decision } from '../../lib/experiment/constants'
import {
  generateVisitorId,
  issueAssignmentContextToken,
  signVisitorCookieValue,
  verifyVisitorCookieValue,
  visitorCookieAttributes,
} from '../../lib/experiment/visitor-identity'
import {
  pointerAllowsStorefrontEnrollment,
  productionEnrollmentVersion,
} from '../../lib/experiment/cutover'
import { isPreviewAllowed } from '../../lib/layout'
import { ensureAssignment } from './assign'
import {
  getAssignment,
  getExperimentVersion,
  getExperimentVersionById,
  getInclusionByAssignment,
  getUnfinishedCateringInclusion,
  parseConfigFromVersionRow,
  type AssignmentRow,
  type ExperimentVersionRow,
  type InclusionRow,
} from './db'
import type { NoshlyEnv } from './env'
import { ensureInclusion } from './include'
import { readActivePointer, readConfigFromKv } from './kv'
import { resolveRenderDecision, type SectionId } from './sections'

export type EnrollmentState =
  | 'enrolled'
  | 'unenrolled'
  | 'preview'
  | 'unavailable'

export interface ExperimentDecision {
  enrollment: EnrollmentState
  visitorId: string | null
  decision: Decision | null
  sectionId: SectionId
  layout: 'control' | 'treatment'
  showToggle: boolean
  assignmentId: string | null
  inclusionId: string | null
  experimentVersionId: number | null
  configDigest: string | null
  contextToken: string | null
  diagnostic: string | null
  /** Set when a new visitor cookie must be written. */
  setVisitorCookie: string | null
  cookieSecure: boolean
}

const ORDINARY: Pick<
  ExperimentDecision,
  'sectionId' | 'layout' | 'showToggle' | 'decision' | 'assignmentId' | 'inclusionId' | 'experimentVersionId' | 'configDigest' | 'contextToken'
> = {
  sectionId: 'regular-menu',
  layout: 'control',
  showToggle: false,
  decision: null,
  assignmentId: null,
  inclusionId: null,
  experimentVersionId: null,
  configDigest: null,
  contextToken: null,
}

function ordinaryUnenrolled(
  partial: Partial<ExperimentDecision> & {
    enrollment: EnrollmentState
    diagnostic: string | null
    visitorId?: string | null
    setVisitorCookie?: string | null
    cookieSecure?: boolean
  },
): ExperimentDecision {
  return {
    ...ORDINARY,
    visitorId: partial.visitorId ?? null,
    setVisitorCookie: partial.setVisitorCookie ?? null,
    cookieSecure: partial.cookieSecure ?? false,
    enrollment: partial.enrollment,
    diagnostic: partial.diagnostic,
  }
}

export interface DecideInput {
  env: NoshlyEnv
  /** False for speculative preload / non-committed reads. */
  committed: boolean
  restaurantId: string | null
  cateringAvailable: boolean
  rawVisitorCookie: string | undefined
  /** Development layout preview — never creates experiment records. */
  forceDevPreview?: boolean
  /** HTTPS deployment → Secure cookie. */
  isSecure: boolean
  nowMs?: number
}

/**
 * Authoritative server decision for a storefront request.
 * Never assigns inside React. Prefetch (committed=false) is read-only.
 */
export async function decideExperimentExperience(
  input: DecideInput,
): Promise<ExperimentDecision> {
  const nowMs = input.nowMs ?? Date.now()

  // Dev preview overrides never touch experiment state.
  if (input.forceDevPreview && isPreviewAllowed()) {
    return ordinaryUnenrolled({
      enrollment: 'preview',
      diagnostic: 'development_preview',
      visitorId: null,
      cookieSecure: input.isSecure,
    })
  }

  let visitorId: string | null = null
  let setVisitorCookie: string | null = null

  try {
    const verified = await verifyVisitorCookieValue(
      input.env.VISITOR_SIGNING_SECRET,
      input.rawVisitorCookie,
    )
    if (verified) {
      visitorId = verified.visitorId
    } else if (input.committed) {
      visitorId = generateVisitorId()
      setVisitorCookie = await signVisitorCookieValue(
        input.env.VISITOR_SIGNING_SECRET,
        visitorId,
        nowMs,
      )
    } else {
      // Prefetch without cookie: do not mint identity or enroll.
      return ordinaryUnenrolled({
        enrollment: 'unenrolled',
        diagnostic: 'prefetch_without_identity',
        cookieSecure: input.isSecure,
      })
    }
  } catch {
    return ordinaryUnenrolled({
      enrollment: 'unavailable',
      diagnostic: 'visitor_identity_failure',
      cookieSecure: input.isSecure,
    })
  }

  // Prefetch with existing identity: read-only lookup; no new bucket/inclusion.
  if (!input.committed) {
    return readOnlyDecision(input, visitorId!, nowMs)
  }

  try {
    const held = await continueUnfinishedWindow({
      input,
      visitorId: visitorId!,
      setVisitorCookie,
      nowMs,
      committed: true,
    })
    if (held) return held

    const pointer = await readActivePointer(input.env.EXPERIMENT_KV)
    if (!pointer) {
      if ((await productionEnrollmentVersion()) != null) {
        return continueExistingProductionVersion({
          input,
          visitorId: visitorId!,
          setVisitorCookie,
          nowMs,
          committed: true,
          experimentId: 'catering-menu',
        })
      }
      return ordinaryUnenrolled({
        enrollment: 'unenrolled',
        diagnostic: 'no_active_pointer',
        visitorId,
        setVisitorCookie,
        cookieSecure: input.isSecure,
      })
    }
    if (!(await pointerAllowsStorefrontEnrollment(pointer.version))) {
      // Stale or pre-cutover v1 pointer: never enroll or continue v1.
      // If this visitor already has a v2 assignment, keep that assignment.
      return continueExistingProductionVersion({
        input,
        visitorId: visitorId!,
        setVisitorCookie,
        nowMs,
        committed: true,
        experimentId: pointer.experiment_id,
      })
    }

    const versionRow = await getExperimentVersion(
      input.env.DB,
      pointer.experiment_id,
      pointer.version,
    )
    if (!versionRow) {
      return ordinaryUnenrolled({
        enrollment: 'unavailable',
        diagnostic: 'missing_d1_version_snapshot',
        visitorId,
        setVisitorCookie,
        cookieSecure: input.isSecure,
      })
    }

    const kvConfig = await readConfigFromKv(
      input.env.EXPERIMENT_KV,
      pointer.experiment_id,
      pointer.version,
    )
    if (!kvConfig) {
      return ordinaryUnenrolled({
        enrollment: 'unavailable',
        diagnostic: 'missing_kv_config',
        visitorId,
        setVisitorCookie,
        cookieSecure: input.isSecure,
      })
    }

    const d1Digest = versionRow.content_digest
    const kvDigest = await digestExactBytes(kvConfig.rawText)
    if (d1Digest !== kvDigest || versionRow.config_json !== kvConfig.rawText) {
      // Prefer D1 snapshot for analysis integrity; refuse enroll if mismatch.
      return ordinaryUnenrolled({
        enrollment: 'unavailable',
        diagnostic: 'kv_d1_config_mismatch',
        visitorId,
        setVisitorCookie,
        cookieSecure: input.isSecure,
      })
    }

    const config = parseConfigFromVersionRow(versionRow)
    const enrollmentPaused = pointer.status === 'paused'

    let assignment: AssignmentRow
    const existing = await getAssignment(
      input.env.DB,
      versionRow.id,
      visitorId!,
    )

    if (existing) {
      assignment = existing
    } else if (enrollmentPaused) {
      return ordinaryUnenrolled({
        enrollment: 'unenrolled',
        diagnostic: 'enrollment_paused',
        visitorId,
        setVisitorCookie,
        cookieSecure: input.isSecure,
      })
    } else {
      const bucket = await ensureAssignment({
        db: input.env.DB,
        secret: input.env.ASSIGNMENT_HMAC_SECRET,
        visitorId: visitorId!,
        experimentVersionId: versionRow.id,
        config,
        configDigest: d1Digest,
        nowMs,
      })
      assignment = bucket.assignment
    }

    let inclusion: InclusionRow | null = null
    if (input.restaurantId) {
      const incl = await ensureInclusion({
        db: input.env.DB,
        assignment,
        config,
        restaurantId: input.restaurantId,
        cateringAvailable: input.cateringAvailable,
        enrollmentPaused,
        nowMs,
      })
      inclusion = incl.inclusion
    } else {
      inclusion = await getInclusionByAssignment(input.env.DB, assignment.id)
    }

    const render = resolveRenderDecision({
      decision: assignment.decision,
      config,
      cateringAvailable: input.cateringAvailable,
      included: Boolean(inclusion),
    })

    const contextToken = await issueAssignmentContextToken(
      input.env.VISITOR_SIGNING_SECRET,
      {
        visitor_id: visitorId!,
        assignment_id: assignment.id,
        experiment_version_id: assignment.experiment_version_id,
        decision: assignment.decision,
        iat: nowMs,
      },
    )

    return {
      enrollment: 'enrolled',
      visitorId,
      decision: assignment.decision,
      sectionId: render.sectionId,
      layout: render.layout,
      showToggle: render.showToggle,
      assignmentId: assignment.id,
      inclusionId: inclusion?.id ?? null,
      experimentVersionId: assignment.experiment_version_id,
      configDigest: assignment.config_digest,
      contextToken,
      diagnostic: null,
      setVisitorCookie,
      cookieSecure: input.isSecure,
    }
  } catch (err) {
    console.error('[experiment] decision_failure', err)
    return ordinaryUnenrolled({
      enrollment: 'unavailable',
      diagnostic: 'decision_failure',
      visitorId,
      setVisitorCookie,
      cookieSecure: input.isSecure,
    })
  }
}

async function loadPublishedVersion(
  input: DecideInput,
  experimentId: string,
  version: number,
): Promise<
  | { ok: true; versionRow: ExperimentVersionRow; configDigest: string }
  | { ok: false; diagnostic: string }
> {
  const versionRow = await getExperimentVersion(
    input.env.DB,
    experimentId,
    version,
  )
  if (!versionRow) {
    return { ok: false, diagnostic: 'missing_d1_version_snapshot' }
  }
  const kvConfig = await readConfigFromKv(
    input.env.EXPERIMENT_KV,
    experimentId,
    version,
  )
  if (!kvConfig) {
    return { ok: false, diagnostic: 'missing_kv_config' }
  }
  const d1Digest = versionRow.content_digest
  const kvDigest = await digestExactBytes(kvConfig.rawText)
  if (d1Digest !== kvDigest || versionRow.config_json !== kvConfig.rawText) {
    return { ok: false, diagnostic: 'kv_d1_config_mismatch' }
  }
  return { ok: true, versionRow, configDigest: d1Digest }
}

/**
 * Keep an included visitor on the version that owns an unfinished window.
 * Do not bucket that visitor into a later active version until the window ends.
 */
async function continueUnfinishedWindow(args: {
  input: DecideInput
  visitorId: string
  setVisitorCookie: string | null
  nowMs: number
  committed: boolean
}): Promise<ExperimentDecision | null> {
  const unfinished = await getUnfinishedCateringInclusion(
    args.input.env.DB,
    args.visitorId,
    args.nowMs,
  )
  if (!unfinished) return null

  const versionRow = await getExperimentVersionById(
    args.input.env.DB,
    unfinished.experiment_version_id,
  )
  if (!versionRow) {
    return ordinaryUnenrolled({
      enrollment: 'unavailable',
      diagnostic: 'missing_d1_version_snapshot',
      visitorId: args.visitorId,
      setVisitorCookie: args.setVisitorCookie,
      cookieSecure: args.input.isSecure,
    })
  }

  const required = await productionEnrollmentVersion()
  if (required != null && versionRow.version !== required) {
    // Do not keep a visitor on unfinished v1 while the redesigned storefront
    // is live. Release must abort if any unfinished v1 window remains.
    return ordinaryUnenrolled({
      enrollment: 'unenrolled',
      diagnostic: 'storefront_version_mismatch',
      visitorId: args.visitorId,
      setVisitorCookie: args.setVisitorCookie,
      cookieSecure: args.input.isSecure,
    })
  }

  const pointer = await readActivePointer(args.input.env.EXPERIMENT_KV)
  if (pointer && pointer.version === versionRow.version) {
    // Active-version path already continues this assignment.
    return null
  }

  const published = await loadPublishedVersion(
    args.input,
    versionRow.experiment_id,
    versionRow.version,
  )
  if (!published.ok) {
    return ordinaryUnenrolled({
      enrollment: args.committed ? 'unavailable' : 'unenrolled',
      diagnostic: published.diagnostic,
      visitorId: args.visitorId,
      setVisitorCookie: args.setVisitorCookie,
      cookieSecure: args.input.isSecure,
    })
  }

  const assignment = await getAssignment(
    args.input.env.DB,
    published.versionRow.id,
    args.visitorId,
  )
  if (!assignment) {
    return ordinaryUnenrolled({
      enrollment: 'unenrolled',
      diagnostic: 'unfinished_window_missing_assignment',
      visitorId: args.visitorId,
      setVisitorCookie: args.setVisitorCookie,
      cookieSecure: args.input.isSecure,
    })
  }

  const config = parseConfigFromVersionRow(published.versionRow)
  const inclusion = await getInclusionByAssignment(
    args.input.env.DB,
    assignment.id,
  )
  const render = resolveRenderDecision({
    decision: assignment.decision,
    config,
    cateringAvailable: args.input.cateringAvailable,
    included: Boolean(inclusion),
  })

  const contextToken = args.committed
    ? await issueAssignmentContextToken(args.input.env.VISITOR_SIGNING_SECRET, {
        visitor_id: args.visitorId,
        assignment_id: assignment.id,
        experiment_version_id: assignment.experiment_version_id,
        decision: assignment.decision,
        iat: args.nowMs,
      })
    : null

  return {
    enrollment: 'enrolled',
    visitorId: args.visitorId,
    decision: assignment.decision,
    sectionId: render.sectionId,
    layout: render.layout,
    showToggle: render.showToggle,
    assignmentId: assignment.id,
    inclusionId: inclusion?.id ?? null,
    experimentVersionId: assignment.experiment_version_id,
    configDigest: assignment.config_digest,
    contextToken,
    diagnostic: 'continuing_unfinished_observation_window',
    setVisitorCookie: args.committed ? args.setVisitorCookie : null,
    cookieSecure: args.input.isSecure,
  }
}

/**
 * Production mismatch path for a stale or pre-cutover pointer.
 * Continue an existing storefront-version assignment only; never create one
 * and never fall back to v1.
 */
async function continueExistingProductionVersion(args: {
  input: DecideInput
  visitorId: string
  setVisitorCookie: string | null
  nowMs: number
  committed: boolean
  experimentId: string
}): Promise<ExperimentDecision> {
  const required = await productionEnrollmentVersion()
  const mismatch = ordinaryUnenrolled({
    enrollment: 'unenrolled',
    diagnostic: 'storefront_version_mismatch',
    visitorId: args.visitorId,
    setVisitorCookie: args.committed ? args.setVisitorCookie : null,
    cookieSecure: args.input.isSecure,
  })
  if (required == null) return mismatch

  const published = await loadPublishedVersion(
    args.input,
    args.experimentId,
    required,
  )
  if (!published.ok) return mismatch

  const assignment = await getAssignment(
    args.input.env.DB,
    published.versionRow.id,
    args.visitorId,
  )
  if (!assignment) return mismatch

  const config = parseConfigFromVersionRow(published.versionRow)
  const inclusion = await getInclusionByAssignment(
    args.input.env.DB,
    assignment.id,
  )
  const render = resolveRenderDecision({
    decision: assignment.decision,
    config,
    cateringAvailable: args.input.cateringAvailable,
    included: Boolean(inclusion),
  })
  const contextToken = args.committed
    ? await issueAssignmentContextToken(args.input.env.VISITOR_SIGNING_SECRET, {
        visitor_id: args.visitorId,
        assignment_id: assignment.id,
        experiment_version_id: assignment.experiment_version_id,
        decision: assignment.decision,
        iat: args.nowMs,
      })
    : null

  return {
    enrollment: 'enrolled',
    visitorId: args.visitorId,
    decision: assignment.decision,
    sectionId: render.sectionId,
    layout: render.layout,
    showToggle: render.showToggle,
    assignmentId: assignment.id,
    inclusionId: inclusion?.id ?? null,
    experimentVersionId: assignment.experiment_version_id,
    configDigest: assignment.config_digest,
    contextToken,
    diagnostic: 'continuing_existing_storefront_version',
    setVisitorCookie: args.committed ? args.setVisitorCookie : null,
    cookieSecure: args.input.isSecure,
  }
}

async function readOnlyDecision(
  input: DecideInput,
  visitorId: string,
  nowMs: number,
): Promise<ExperimentDecision> {
  try {
    const held = await continueUnfinishedWindow({
      input,
      visitorId,
      setVisitorCookie: null,
      nowMs,
      committed: false,
    })
    if (held) return held

    const pointer = await readActivePointer(input.env.EXPERIMENT_KV)
    if (!pointer) {
      if ((await productionEnrollmentVersion()) != null) {
        return continueExistingProductionVersion({
          input,
          visitorId,
          setVisitorCookie: null,
          nowMs,
          committed: false,
          experimentId: 'catering-menu',
        })
      }
      return ordinaryUnenrolled({
        enrollment: 'unenrolled',
        diagnostic: 'prefetch_no_pointer',
        visitorId,
        cookieSecure: input.isSecure,
      })
    }
    if (!(await pointerAllowsStorefrontEnrollment(pointer.version))) {
      return continueExistingProductionVersion({
        input,
        visitorId,
        setVisitorCookie: null,
        nowMs,
        committed: false,
        experimentId: pointer.experiment_id,
      })
    }
    const versionRow = await getExperimentVersion(
      input.env.DB,
      pointer.experiment_id,
      pointer.version,
    )
    if (!versionRow) {
      return ordinaryUnenrolled({
        enrollment: 'unenrolled',
        diagnostic: 'prefetch_no_version',
        visitorId,
        cookieSecure: input.isSecure,
      })
    }
    const assignment = await getAssignment(
      input.env.DB,
      versionRow.id,
      visitorId,
    )
    if (!assignment) {
      return ordinaryUnenrolled({
        enrollment: 'unenrolled',
        diagnostic: 'prefetch_no_assignment',
        visitorId,
        cookieSecure: input.isSecure,
      })
    }
    const config = parseConfigFromVersionRow(versionRow)
    const inclusion = await getInclusionByAssignment(input.env.DB, assignment.id)
    const render = resolveRenderDecision({
      decision: assignment.decision,
      config,
      cateringAvailable: input.cateringAvailable,
      included: Boolean(inclusion),
    })
    return {
      enrollment: 'enrolled',
      visitorId,
      decision: assignment.decision,
      sectionId: render.sectionId,
      layout: render.layout,
      showToggle: render.showToggle,
      assignmentId: assignment.id,
      inclusionId: inclusion?.id ?? null,
      experimentVersionId: assignment.experiment_version_id,
      configDigest: assignment.config_digest,
      contextToken: null,
      diagnostic: 'prefetch_readonly',
      setVisitorCookie: null,
      cookieSecure: input.isSecure,
    }
  } catch {
    return ordinaryUnenrolled({
      enrollment: 'unenrolled',
      diagnostic: 'prefetch_read_failure',
      visitorId,
      cookieSecure: input.isSecure,
    })
  }
}

export function applyVisitorCookie(
  decision: ExperimentDecision,
  setCookie: (
    name: string,
    value: string,
    opts: {
      path: string
      httpOnly: boolean
      secure: boolean
      sameSite: 'lax'
      maxAge: number
    },
  ) => void,
): void {
  if (!decision.setVisitorCookie) return
  const attrs = visitorCookieAttributes(decision.cookieSecure)
  setCookie(attrs.name, decision.setVisitorCookie, {
    path: attrs.path,
    httpOnly: attrs.httpOnly,
    secure: attrs.secure,
    sameSite: attrs.sameSite,
    maxAge: attrs.maxAge,
  })
}

export function validatePublishedConfigText(text: string): ExperimentConfig {
  const parsed = parseAndValidateConfigJson(text)
  if (!parsed.ok) {
    throw new Error(
      parsed.errors.map((e) => `${e.path || 'root'}: ${e.message}`).join('; '),
    )
  }
  return parsed.config
}
