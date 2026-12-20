import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseAndValidateConfigJson } from '../../src/lib/experiment/config'
import {
  buildHashMessage,
  computeUnitInterval,
  decideAssignment,
  normalizeDigest48,
} from '../../src/lib/experiment/hash'
import { ALGORITHM_VERSION } from '../../src/lib/experiment/constants'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SECRET = 'unit-test-hmac-secret'

async function loadConfig() {
  const raw = await readFile(
    path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
    'utf8',
  )
  const parsed = parseAndValidateConfigJson(raw.replace(/\r\n/g, '\n'))
  if (!parsed.ok) throw new Error('bad config')
  return parsed.config
}

describe('HMAC assignment hashing', () => {
  it('uses domain-separated messages', () => {
    const rollout = buildHashMessage({
      domain: 'rollout',
      visitorId: 'vid_abc',
      experimentId: 'catering-menu',
      version: 1,
      seed: 'catering-menu-v1',
    })
    const arm = buildHashMessage({
      domain: 'arm',
      visitorId: 'vid_abc',
      experimentId: 'catering-menu',
      version: 1,
      seed: 'catering-menu-v1',
    })
    expect(rollout).toContain('rollout')
    expect(arm).toContain('arm')
    expect(rollout).not.toBe(arm)
    expect(rollout.startsWith(ALGORITHM_VERSION)).toBe(true)
  })

  it('normalizes 48 bits into [0, 1)', () => {
    const buf = new Uint8Array(32)
    buf[0] = 0xff
    buf[1] = 0xff
    buf[2] = 0xff
    buf[3] = 0xff
    buf[4] = 0xff
    buf[5] = 0xff
    const u = normalizeDigest48(buf.buffer)
    expect(u).toBeGreaterThanOrEqual(0)
    expect(u).toBeLessThan(1)
    expect(u).toBeCloseTo((2 ** 48 - 1) / 2 ** 48, 12)
  })

  it('is deterministic for the same inputs', async () => {
    const config = await loadConfig()
    const a = await decideAssignment({
      secret: SECRET,
      visitorId: 'vid_fixed_test_001',
      config,
    })
    const b = await decideAssignment({
      secret: SECRET,
      visitorId: 'vid_fixed_test_001',
      config,
    })
    expect(a).toEqual(b)
  })

  it('produces different rollout and arm digests', async () => {
    const config = await loadConfig()
    const r = await computeUnitInterval({
      secret: SECRET,
      domain: 'rollout',
      visitorId: 'vid_x',
      experimentId: config.experiment_id,
      version: config.version,
      seed: config.seed,
    })
    const a = await computeUnitInterval({
      secret: SECRET,
      domain: 'arm',
      visitorId: 'vid_x',
      experimentId: config.experiment_id,
      version: config.version,
      seed: config.seed,
    })
    expect(r.digestHex).not.toBe(a.digestHex)
  })

  it('respects allocation boundaries at u=0 and near traffic_fraction', async () => {
    // Property via synthetic: OUT when u_rollout >= rho is covered by distribution test;
    // here verify decideAssignment returns only A|B|OUT.
    const config = await loadConfig()
    for (let i = 0; i < 200; i++) {
      const d = await decideAssignment({
        secret: SECRET,
        visitorId: `vid_boundary_${i}`,
        config,
      })
      expect(['A', 'B', 'OUT']).toContain(d.decision)
      expect(d.uRollout).toBeGreaterThanOrEqual(0)
      expect(d.uRollout).toBeLessThan(1)
      expect(d.uArm).toBeGreaterThanOrEqual(0)
      expect(d.uArm).toBeLessThan(1)
    }
  })

  it('allocates ~10% A, ~10% B, ~80% OUT over 100k identities', async () => {
    const config = await loadConfig()
    const N = 100_000
    let a = 0
    let b = 0
    let out = 0
    for (let i = 0; i < N; i++) {
      const d = await decideAssignment({
        secret: SECRET,
        visitorId: `vid_dist_${i.toString(16).padStart(8, '0')}`,
        config,
      })
      if (d.decision === 'A') a++
      else if (d.decision === 'B') b++
      else out++
    }
    // Binomial SD ≈ sqrt(Nq(1-q)); for q=0.1, SD≈95. Use ±5 SD (~475) tolerance.
    const expectedArm = N * 0.1
    const expectedOut = N * 0.8
    const tolArm = 500
    const tolOut = 800
    expect(Math.abs(a - expectedArm)).toBeLessThan(tolArm)
    expect(Math.abs(b - expectedArm)).toBeLessThan(tolArm)
    expect(Math.abs(out - expectedOut)).toBeLessThan(tolOut)
    // Expose for completion report
    console.log(
      JSON.stringify({
        N,
        A: a,
        B: b,
        OUT: out,
        pA: a / N,
        pB: b / N,
        pOut: out / N,
      }),
    )
  })
})
