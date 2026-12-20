import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { decideAssignment } from '../../src/lib/experiment/hash'
import {
  generateVisitorId,
  signVisitorCookieValue,
} from '../../src/lib/experiment/visitor-identity'
import { ensureAssignment } from '../../src/server/experiment/assign'
import { decideExperimentExperience } from '../../src/server/experiment/decide'
import {
  getExperimentVersion,
  parseConfigFromVersionRow,
} from '../../src/server/experiment/db'
import { ensureInclusion } from '../../src/server/experiment/include'
import { setEnrollmentStatus } from '../../src/server/experiment/publish'
import {
  TEST_PERSIST,
  TEST_SECRETS,
  publishV1Local,
  withLocalPlatform,
} from '../helpers/local-platform'

describe('assignment + inclusion integration (local D1/KV)', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('persists sticky assignments and does not change on secret rotation', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      expect(version).toBeTruthy()
      const config = parseConfigFromVersionRow(version!)
      const visitorId = generateVisitorId()

      const first = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })

      const rotated = await ensureAssignment({
        db: env.DB,
        secret: 'a-completely-different-secret',
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })

      expect(rotated.assignment.decision).toBe(first.assignment.decision)
      expect(rotated.assignment.id).toBe(first.assignment.id)
      expect(rotated.created).toBe(false)

      // Fresh compute with new secret would differ often — sticky row wins.
      const recomputed = await decideAssignment({
        secret: 'a-completely-different-secret',
        visitorId,
        config,
      })
      // We only assert persistence equality; recomputed may or may not match.
      expect(rotated.assignment.decision).toBe(first.assignment.decision)
      void recomputed
    })
  })

  it('dedupes lifecycle events across repeated refreshes', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = generateVisitorId()

      for (let i = 0; i < 5; i++) {
        await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
        })
      }

      const count = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM events
         WHERE name = 'experiment_bucketed' AND visitor_id = ?`,
      )
        .bind(visitorId)
        .first<{ n: number }>()
      expect(count?.n).toBe(1)

      const assignments = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM assignments WHERE visitor_id = ?`,
      )
        .bind(visitorId)
        .first<{ n: number }>()
      expect(assignments?.n).toBe(1)
    })
  })

  it('handles concurrent assignment attempts for one identity', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = generateVisitorId()

      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          ensureAssignment({
            db: env.DB,
            secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
            visitorId,
            experimentVersionId: version!.id,
            config,
            configDigest: version!.content_digest,
          }),
        ),
      )

      const ids = new Set(results.map((r) => r.assignment.id))
      expect(ids.size).toBe(1)
      const decisions = new Set(results.map((r) => r.assignment.decision))
      expect(decisions.size).toBe(1)

      const eventCount = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM events WHERE lifecycle_key = ?`,
      )
        .bind(`bucket:${version!.id}:${visitorId}`)
        .first<{ n: number }>()
      expect(eventCount?.n).toBe(1)
    })
  })

  it('includes A and B at eligible restaurants; never includes OUT', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)

      // Find A, B, OUT identities
      const found: Record<string, string> = {}
      for (let i = 0; i < 50_000 && Object.keys(found).length < 3; i++) {
        const visitorId = `vid_find_${i}`
        const d = await decideAssignment({
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          config,
        })
        if (!found[d.decision]) found[d.decision] = visitorId
      }
      expect(found.A && found.B && found.OUT).toBeTruthy()

      for (const decision of ['A', 'B', 'OUT'] as const) {
        const visitorId = found[decision]!
        const bucket = await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
        })
        const incl = await ensureInclusion({
          db: env.DB,
          assignment: bucket.assignment,
          config,
          restaurantId: 'resto-harbor-bowl',
          cateringAvailable: true,
          enrollmentPaused: false,
        })
        if (decision === 'OUT') {
          expect(incl.inclusion).toBeNull()
          expect(incl.skippedReason).toBe('out')
        } else {
          expect(incl.inclusion?.variant).toBe(decision)
        }
      }
    })
  })

  it('supports delayed inclusion and concurrent inclusion attempts', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)

      let visitorId = ''
      for (let i = 0; i < 20_000; i++) {
        const id = `vid_delay_${i}`
        const d = await decideAssignment({
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId: id,
          config,
        })
        if (d.decision === 'A') {
          visitorId = id
          break
        }
      }
      expect(visitorId).toBeTruthy()

      const bucket = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })

      // Ineligible restaurant first — no inclusion
      const skipped = await ensureInclusion({
        db: env.DB,
        assignment: bucket.assignment,
        config,
        restaurantId: 'resto-green-spoon',
        cateringAvailable: false,
        enrollmentPaused: false,
      })
      expect(skipped.inclusion).toBeNull()

      // Later eligible visit — include once
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          ensureInclusion({
            db: env.DB,
            assignment: bucket.assignment,
            config,
            restaurantId: 'resto-harbor-bowl',
            cateringAvailable: true,
            enrollmentPaused: false,
          }),
        ),
      )
      const inclusionIds = new Set(
        results.map((r) => r.inclusion?.id).filter(Boolean),
      )
      expect(inclusionIds.size).toBe(1)
      const eventCount = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM events WHERE name = 'experiment_included' AND visitor_id = ?`,
      )
        .bind(visitorId)
        .first<{ n: number }>()
      expect(eventCount?.n).toBe(1)
    })
  })

  it('pauses new enrollment and new inclusions; keeps existing experience', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)

      let enrolledVisitor = ''
      for (let i = 0; i < 20_000; i++) {
        const id = `vid_pause_${i}`
        const d = await decideAssignment({
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId: id,
          config,
        })
        if (d.decision === 'B') {
          enrolledVisitor = id
          break
        }
      }

      const cookie = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        enrolledVisitor,
      )

      const before = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(before.enrollment).toBe('enrolled')
      expect(before.decision).toBe('B')
      expect(before.showToggle).toBe(true)
      expect(before.inclusionId).toBeTruthy()

      await setEnrollmentStatus(env.EXPERIMENT_KV, 'catering-menu', 1, 'paused')

      // Already enrolled visitor still gets experience
      const after = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(after.enrollment).toBe('enrolled')
      expect(after.decision).toBe('B')
      expect(after.showToggle).toBe(true)

      // New visitor is not enrolled while paused
      const fresh = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: undefined,
        isSecure: false,
      })
      expect(fresh.enrollment).toBe('unenrolled')
      expect(fresh.diagnostic).toBe('enrollment_paused')
      expect(fresh.showToggle).toBe(false)

      // Bucket on the home page, then pause before the first eligible restaurant visit.
      await setEnrollmentStatus(env.EXPERIMENT_KV, 'catering-menu', 1, 'active')
      let bucketOnlyVisitor = ''
      for (let i = 0; i < 20_000; i++) {
        const id = `vid_pause_bucket_${i}`
        const d = await decideAssignment({
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId: id,
          config,
        })
        if (d.decision === 'B') {
          bucketOnlyVisitor = id
          break
        }
      }
      const bucketCookie = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        bucketOnlyVisitor,
      )
      const bucketed = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: null,
        cateringAvailable: false,
        rawVisitorCookie: bucketCookie,
        isSecure: false,
      })
      expect(bucketed.decision).toBe('B')
      expect(bucketed.inclusionId).toBeNull()

      await setEnrollmentStatus(env.EXPERIMENT_KV, 'catering-menu', 1, 'paused')
      const pausedVisit = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: bucketCookie,
        isSecure: false,
      })
      expect(pausedVisit.decision).toBe('B')
      expect(pausedVisit.inclusionId).toBeNull()
      expect(pausedVisit.showToggle).toBe(false)
      expect(pausedVisit.layout).toBe('control')
      expect(pausedVisit.sectionId).toBe('regular-menu')
    })
  })

  it('prefetch (committed=false) does not create assignments or inclusions', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)

      const decision = await decideExperimentExperience({
        env,
        committed: false,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: undefined,
        isSecure: false,
      })
      expect(decision.enrollment).toBe('unenrolled')
      expect(decision.diagnostic).toBe('prefetch_without_identity')

      const count = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM assignments`,
      ).first<{ n: number }>()
      expect(count?.n).toBe(0)

      // With cookie but committed=false: still no new rows
      const visitorId = generateVisitorId()
      const cookie = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        visitorId,
      )
      await decideExperimentExperience({
        env,
        committed: false,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      const count2 = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM assignments`,
      ).first<{ n: number }>()
      expect(count2?.n).toBe(0)
    })
  })

  it('returns ordinary storefront when KV/D1 unavailable semantics apply', async () => {
    await withLocalPlatform(async (env) => {
      // No publish → no pointer
      const decision = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: undefined,
        isSecure: false,
      })
      expect(decision.enrollment).toBe('unenrolled')
      expect(decision.showToggle).toBe(false)
      expect(decision.layout).toBe('control')
      expect(decision.diagnostic).toBe('no_active_pointer')
    })
  })

  it('SSR render fields differ for A vs B vs OUT', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const found: Record<string, string> = {}
      for (let i = 0; i < 50_000 && Object.keys(found).length < 3; i++) {
        const id = `vid_ssr_${i}`
        const d = await decideAssignment({
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId: id,
          config,
        })
        if (!found[d.decision]) found[d.decision] = id
      }

      for (const decision of ['A', 'B', 'OUT'] as const) {
        const cookie = await signVisitorCookieValue(
          TEST_SECRETS.VISITOR_SIGNING_SECRET,
          found[decision]!,
        )
        const result = await decideExperimentExperience({
          env,
          committed: true,
          restaurantId: 'resto-harbor-bowl',
          cateringAvailable: true,
          rawVisitorCookie: cookie,
          isSecure: false,
        })
        expect(result.decision).toBe(decision)
        if (decision === 'B') {
          expect(result.showToggle).toBe(true)
          expect(result.layout).toBe('treatment')
        } else {
          expect(result.showToggle).toBe(false)
          expect(result.layout).toBe('control')
        }
      }

      // Non-eligible restaurant: no toggle even for B
      const cookieB = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        found.B!,
      )
      const green = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-green-spoon',
        cateringAvailable: false,
        rawVisitorCookie: cookieB,
        isSecure: false,
      })
      expect(green.decision).toBe('B')
      expect(green.showToggle).toBe(false)
    })
  })
})
