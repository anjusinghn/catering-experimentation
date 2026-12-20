import { describe, expect, it } from 'vitest'
import { prospectivePower } from '../../src/lib/statistics/power'
import {
  equalAllocationSampleSize,
  minimumDetectableEffect,
  numericalSampleSize,
} from '../../src/lib/statistics/sample-size'
import {
  equalAllocationEquivalenceSampleSize,
  equivalencePower,
} from '../../src/lib/statistics/equivalence-power'
import { experimentDurationPlan } from '../../src/lib/statistics/duration'
import { bucketingSrm, inclusionSrm, rateOrNull } from '../../src/lib/statistics/srm'
import { visitorBootstrap } from '../../src/lib/statistics/bootstrap'
import { mulberry32 } from '../../src/lib/statistics/prng'
import {
  FIXTURE_EQUIVALENCE_PLAN,
  FIXTURE_EXPECTED,
  FIXTURE_SUPERIORITY_PLAN,
  FIXTURE_TOLERANCE,
} from '../../src/lib/statistics/fixtures'

describe('power and sample size fixtures', () => {
  it('matches superiority planning fixture', () => {
    const n = equalAllocationSampleSize({
      sigma: FIXTURE_SUPERIORITY_PLAN.sigma,
      effect: FIXTURE_SUPERIORITY_PLAN.effect,
      alpha: 0.05,
      power: 0.8,
    })
    expect(n.nPerArm).not.toBeNull()
    expect(Math.abs((n.nPerArm ?? 0) - FIXTURE_EXPECTED.superiorityN)).toBeLessThan(
      FIXTURE_TOLERANCE.n,
    )
    const p = prospectivePower({
      effect: 0.3,
      varianceA: 900,
      varianceB: 900,
      nA: 200_000,
      nB: 200_000,
    })
    expect(Math.abs((p.power ?? 0) - FIXTURE_EXPECTED.powerAt200k)).toBeLessThan(
      FIXTURE_TOLERANCE.power,
    )
  })

  it('matches equivalence planning fixture', () => {
    const n = equalAllocationEquivalenceSampleSize({
      sigma: FIXTURE_EQUIVALENCE_PLAN.sigma,
      epsilon: FIXTURE_EQUIVALENCE_PLAN.epsilon,
    })
    expect(Math.abs((n.nPerArm ?? 0) - FIXTURE_EXPECTED.equivalenceN)).toBeLessThan(2)
    const atDetect = equivalencePower({
      effect: 0,
      varianceA: 900,
      varianceB: 900,
      nA: 156_978,
      nB: 156_978,
      epsilon: 0.1,
    })
    expect(atDetect.power ?? 1).toBeLessThan(0.2)
  })

  it('shows smaller effects need larger n and numerical search works', () => {
    const n30 = equalAllocationSampleSize({ sigma: 30, effect: 0.3 }).nPerArm!
    const n15 = equalAllocationSampleSize({ sigma: 30, effect: 0.15 }).nPerArm!
    expect(n15 / n30).toBeGreaterThan(3.9)
    const searched = numericalSampleSize({
      effect: 0.3,
      varianceA: 900,
      varianceB: 900,
      allocationA: 1,
      allocationB: 1,
    })
    expect(searched.nPerArm).toBeGreaterThan(150_000)
    expect(minimumDetectableEffect({ sigma: 30, nPerArm: 156_978 }).mde).toBeCloseTo(
      0.3,
      2,
    )
  })
})

describe('duration planner', () => {
  it('uses window + lag and returns infinite when rates are zero', () => {
    const ok = experimentDurationPlan({
      dailyNewCandidates: 10_000,
      trafficFraction: 0.2,
      pA: 0.5,
      pB: 0.5,
      inclusionRate: 0.3,
      requiredMatureA: 157_000,
      requiredMatureB: 157_000,
    })
    expect(ok.status).toBe('ok')
    expect(ok.includedAPerDay).toBeCloseTo(300)
    expect(ok.recruitmentDays).toBeCloseTo(157_000 / 300, 8)
    expect(ok.maturationDays).toBe(16)
    expect(ok.totalDays).toBeCloseTo(157_000 / 300 + 16, 8)

    const inf = experimentDurationPlan({
      dailyNewCandidates: 0,
      trafficFraction: 0.2,
      pA: 0.5,
      pB: 0.5,
      inclusionRate: 0.3,
      requiredMatureA: 100,
      requiredMatureB: 100,
    })
    expect(inf.status).toBe('infinite')
  })
})

describe('SRM diagnostics', () => {
  it('passes a near-expected v1 split and flags a severe mismatch', () => {
    const ok = bucketingSrm({ A: 1000, B: 980, OUT: 8020 }, 0.2, 0.5, 0.5)
    expect(ok.status).toBe('ok')
    const bad = bucketingSrm({ A: 4000, B: 1000, OUT: 5000 }, 0.2, 0.5, 0.5)
    expect(bad.status).toBe('mismatch')
  })

  it('uses exact/simulated methods when expected counts are small', () => {
    const small = inclusionSrm(2, 3, 0.5, 0.5)
    expect(['exact_binomial', 'monte_carlo_multinomial']).toContain(small.method)
  })

  it('handles empty populations and zero denominators', () => {
    expect(inclusionSrm(0, 0, 0.5, 0.5).status).toBe('unavailable')
    expect(rateOrNull(1, 0)).toBeNull()
  })
})

describe('seeded bootstrap and PRNG', () => {
  it('is reproducible for the same seed', () => {
    const a = [0, 0, 10, 12, 8, 0, 40]
    const b = [0, 11, 9, 15, 0, 7, 13]
    const r1 = visitorBootstrap({ outcomesA: a, outcomesB: b, seed: 7, replicates: 400 })
    const r2 = visitorBootstrap({ outcomesA: a, outcomesB: b, seed: 7, replicates: 400 })
    expect(r1.effectCiLower).toBe(r2.effectCiLower)
    expect(r1.effectCiUpper).toBe(r2.effectCiUpper)
  })

  it('emits a deterministic mulberry32 stream', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })
})
