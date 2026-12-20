import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { digestExactBytes } from '../../src/lib/experiment/config'
import { signVisitorCookieValue } from '../../src/lib/experiment/visitor-identity'
import { decideExperimentExperience } from '../../src/server/experiment/decide'
import {
  getExperimentVersion,
  parseConfigFromVersionRow,
} from '../../src/server/experiment/db'
import { readActivePointer, readConfigFromKv } from '../../src/server/experiment/kv'
import {
  cutoverPausedV1ToActiveV2,
  setEnrollmentStatus,
} from '../../src/server/experiment/publish'
import { decideAssignment } from '../../src/lib/experiment/hash'
import {
  TEST_PERSIST,
  TEST_SECRETS,
  loadV1Bytes,
  loadV2Bytes,
  publishV1Local,
  publishV2Local,
  withLocalPlatform,
} from '../helpers/local-platform'

async function findVisitorForDecision(
  secret: string,
  config: ReturnType<typeof parseConfigFromVersionRow>,
  decision: 'A' | 'B',
  prefix: string,
): Promise<string> {
  for (let i = 0; i < 20_000; i++) {
    const id = `${prefix}_${i}`
    const hashed = await decideAssignment({ secret, visitorId: id, config })
    if (hashed.decision === decision) return id
  }
  throw new Error(`No ${decision} visitor found for ${prefix}`)
}

describe('paused v1 to active v2 cutover', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('switches only the pointer after verifying published v2 and zero unfinished v1 inclusions', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const v1Before = await getExperimentVersion(env.DB, 'catering-menu', 1)
      await setEnrollmentStatus(env.EXPERIMENT_KV, 'catering-menu', 1, 'paused')
      const v2Publish = await publishV2Local(env, { skipActivate: true })
      expect(v2Publish.ok).toBe(true)
      expect(await readActivePointer(env.EXPERIMENT_KV)).toMatchObject({
        version: 1,
        status: 'paused',
      })

      const v2Bytes = await loadV2Bytes()
      const result = await cutoverPausedV1ToActiveV2({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        v2ExactBytes: v2Bytes,
      })
      expect(result.ok).toBe(true)
      expect(result.unfinishedV1).toBe(0)
      expect(result.digest).toBe(await digestExactBytes(v2Bytes))
      expect(result.pointer).toMatchObject({
        experiment_id: 'catering-menu',
        version: 2,
        status: 'active',
      })

      const v1After = await getExperimentVersion(env.DB, 'catering-menu', 1)
      expect(v1After?.config_json).toBe(v1Before?.config_json)
      expect(v1After?.content_digest).toBe(v1Before?.content_digest)
      expect(v1After?.config_json).toBe(await loadV1Bytes())

      const kvV2 = await readConfigFromKv(env.EXPERIMENT_KV, 'catering-menu', 2)
      expect(kvV2?.rawText).toBe(v2Bytes)
    })
  })

  it('refuses cutover while v1 is still active', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      await publishV2Local(env, { skipActivate: true })
      const result = await cutoverPausedV1ToActiveV2({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        v2ExactBytes: await loadV2Bytes(),
      })
      expect(result.ok).toBe(false)
      expect(result.message).toMatch(/paused catering-menu v1/)
      expect(await readActivePointer(env.EXPERIMENT_KV)).toMatchObject({
        version: 1,
        status: 'active',
      })
    })
  })

  it('refuses cutover when an unfinished v1 inclusion remains', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const v1 = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const visitorId = await findVisitorForDecision(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        parseConfigFromVersionRow(v1!),
        'B',
        'vid_cutover_hold',
      )
      const cookie = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        visitorId,
      )
      const enrolled = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(enrolled.inclusionId).toBeTruthy()

      await setEnrollmentStatus(env.EXPERIMENT_KV, 'catering-menu', 1, 'paused')
      await publishV2Local(env, { skipActivate: true })
      const result = await cutoverPausedV1ToActiveV2({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        v2ExactBytes: await loadV2Bytes(),
      })
      expect(result.ok).toBe(false)
      expect(result.unfinishedV1).toBe(1)
      expect(await readActivePointer(env.EXPERIMENT_KV)).toMatchObject({
        version: 1,
        status: 'paused',
      })
    })
  })

  it('refuses cutover when published v2 bytes do not match the local file', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      await setEnrollmentStatus(env.EXPERIMENT_KV, 'catering-menu', 1, 'paused')
      await publishV2Local(env, { skipActivate: true })
      const tampered = (await loadV2Bytes()).replace(
        '"traffic_fraction": 0.2',
        '"traffic_fraction": 0.3',
      )
      const result = await cutoverPausedV1ToActiveV2({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        v2ExactBytes: tampered,
      })
      expect(result.ok).toBe(false)
      expect(await readActivePointer(env.EXPERIMENT_KV)).toMatchObject({
        version: 1,
        status: 'paused',
      })
    })
  })
})
