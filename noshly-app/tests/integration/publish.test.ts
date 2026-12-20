import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { digestExactBytes } from '../../src/lib/experiment/config'
import { publishExperimentConfig } from '../../src/server/experiment/publish'
import { readActivePointer, readConfigFromKv } from '../../src/server/experiment/kv'
import { getExperimentVersion } from '../../src/server/experiment/db'
import {
  TEST_PERSIST,
  loadV1Bytes,
  withLocalPlatform,
} from '../helpers/local-platform'

describe('local experiment publication', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('publishes immutable snapshot to D1 and identical bytes to KV', async () => {
    await withLocalPlatform(async (env) => {
      const exactBytes = await loadV1Bytes()
      const result = await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes,
      })
      expect(result.ok).toBe(true)
      expect(result.digest).toBe(await digestExactBytes(exactBytes))

      const row = await getExperimentVersion(env.DB, 'catering-menu', 1)
      expect(row?.config_json).toBe(exactBytes)
      expect(row?.content_digest).toBe(result.digest)

      const kv = await readConfigFromKv(env.EXPERIMENT_KV, 'catering-menu', 1)
      expect(kv?.rawText).toBe(exactBytes)

      const pointer = await readActivePointer(env.EXPERIMENT_KV)
      expect(pointer).toMatchObject({
        experiment_id: 'catering-menu',
        version: 1,
        status: 'active',
      })
    })
  })

  it('refuses overwrite with different content', async () => {
    await withLocalPlatform(async (env) => {
      const exactBytes = await loadV1Bytes()
      await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes,
      })
      const tampered = exactBytes.replace('"traffic_fraction": 0.2', '"traffic_fraction": 0.3')
      const second = await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes: tampered,
      })
      expect(second.ok).toBe(false)
      expect(second.phase).toBe('rejected')
    })
  })

  it('resumes idempotently after successful publish', async () => {
    await withLocalPlatform(async (env) => {
      const exactBytes = await loadV1Bytes()
      const first = await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes,
      })
      const second = await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes,
      })
      expect(first.ok).toBe(true)
      expect(second.ok).toBe(true)
      expect(second.phase).toBe('already_published')
      expect(second.digest).toBe(first.digest)
    })
  })

  it('can publish D1+KV then activate later (partial recovery path)', async () => {
    await withLocalPlatform(async (env) => {
      const exactBytes = await loadV1Bytes()
      const partial = await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes,
        skipActivate: true,
      })
      expect(partial.ok).toBe(true)
      expect(partial.phase).toBe('verified')
      expect(await readActivePointer(env.EXPERIMENT_KV)).toBeNull()

      const resumed = await publishExperimentConfig({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        exactBytes,
      })
      expect(resumed.ok).toBe(true)
      expect(await readActivePointer(env.EXPERIMENT_KV)).toMatchObject({
        status: 'active',
        version: 1,
      })
    })
  })
})
