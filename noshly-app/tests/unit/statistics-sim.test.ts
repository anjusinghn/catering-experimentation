import { describe, expect, it } from 'vitest'
import {
  generateSyntheticTraffic,
  matureIncludedOutcomes,
  scenarioConfig,
  simulateDuplicates,
} from '../../src/lib/statistics/simulator'
import { analyzeDifferenceNormal } from '../../src/lib/statistics/inference'
import { runPeekingDemo } from '../../src/lib/statistics/monte-carlo'
import { analyzeExperiment } from '../../src/lib/statistics/analysis'
import { bucketingSrm, inclusionSrm } from '../../src/lib/statistics/srm'

describe('seeded simulator scenarios', () => {
  it('is reproducible and keeps zeros in mature outcomes', () => {
    const a = generateSyntheticTraffic(scenarioConfig('aa', 99))
    const b = generateSyntheticTraffic(scenarioConfig('aa', 99))
    expect(a).toEqual(b)
    const out = matureIncludedOutcomes(a)
    expect(out.A.some((y) => y === 0)).toBe(true)
    expect(a.some((v) => v.decision === 'OUT')).toBe(true)
    expect(a.some((v) => (v.decision === 'A' || v.decision === 'B') && !v.included)).toBe(
      true,
    )
    const included = a.find((v) => v.included)
    expect(included?.includedAtMs).toBeGreaterThan(0)
    expect(included?.observationDeadlineMs).toBe(
      (included?.includedAtMs ?? 0) + 14 * 24 * 60 * 60 * 1000,
    )
  })

  it('introduces treatment effects independently of assignment', () => {
    const pos = matureIncludedOutcomes(
      generateSyntheticTraffic(scenarioConfig('detectable_positive', 3)),
    )
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
    expect(mean(pos.B)).toBeGreaterThan(mean(pos.A))
  })

  it('simulates a harmful treatment effect', () => {
    const harm = matureIncludedOutcomes(
      generateSyntheticTraffic(scenarioConfig('harmful', 8)),
    )
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
    expect(mean(harm.B)).toBeLessThan(mean(harm.A))
  })

  it('keeps a low-sample inconclusive cohort small', () => {
    const visitors = generateSyntheticTraffic(scenarioConfig('inconclusive', 2))
    const out = matureIncludedOutcomes(visitors)
    expect(out.A.length + out.B.length).toBeLessThan(200)
  })

  it('shows biased inclusion can break the inclusion SRM while buckets stay mixed', () => {
    const visitors = generateSyntheticTraffic(scenarioConfig('biased_inclusion', 4))
    const includedA = visitors.filter((v) => v.included && v.decision === 'A').length
    const includedB = visitors.filter((v) => v.included && v.decision === 'B').length
    expect(includedB).toBeLessThan(includedA)
    const srm = inclusionSrm(includedA, includedB, 0.5, 0.5)
    expect(srm.status).toBe('mismatch')
  })

  it('missing B render acks do not remove B visitors from outcomes', () => {
    const visitors = generateSyntheticTraffic(scenarioConfig('missing_b_acks', 5))
    const includedB = visitors.filter((v) => v.included && v.decision === 'B')
    const acksB = includedB.filter((v) => v.renderAck).length
    expect(acksB).toBeLessThan(includedB.length)
    expect(matureIncludedOutcomes(visitors).B).toHaveLength(includedB.length)
  })

  it('counts duplicate attempts separately from unique orders/events', () => {
    const d = simulateDuplicates(scenarioConfig('duplicate_attempts', 6))
    expect(d.attemptedEvents).toBe(d.uniqueEvents * 2)
    expect(d.attemptedOrders).toBe(d.uniqueOrders * 2)
  })

  it('flags a deliberately skewed bucketing ratio', () => {
    const visitors = generateSyntheticTraffic(scenarioConfig('srm_mismatch', 7))
    const bucketed = {
      A: visitors.filter((v) => v.decision === 'A').length,
      B: visitors.filter((v) => v.decision === 'B').length,
      OUT: visitors.filter((v) => v.decision === 'OUT').length,
    }
    expect(bucketed.A).toBeGreaterThan(bucketed.B)
    const srm = bucketingSrm(bucketed, 0.2, 0.5, 0.5)
    expect(srm.status).toBe('mismatch')
  })

  it('peeking can inflate A/A rejects relative to a single final look', () => {
    const demo = runPeekingDemo({
      iterations: 40,
      seed: 11,
      looks: 5,
      nCandidatesFinal: 1200,
    })
    expect(demo.peekingRejectRate).toBeGreaterThanOrEqual(demo.finalOnlyRejectRate)
  })

  it('labels small live cohorts as interim exploratory', () => {
    const result = analyzeExperiment({
      experimentId: 'catering-menu',
      experimentVersion: 1,
      analysisCutoffMs: Date.now(),
      outcomes: [
        { variant: 'A', bookingsCents: 0 },
        { variant: 'A', bookingsCents: 1000 },
        { variant: 'B', bookingsCents: 0 },
        { variant: 'B', bookingsCents: 1200 },
      ],
      pendingInclusions: 1,
      matureInclusions: 4,
      bucketed: { A: 10, B: 11, OUT: 80 },
      included: { A: 2, B: 2 },
      renderAcks: { A: 1, B: 1 },
    })
    expect(result.analysisStatus).toBe('interim_exploratory')
    expect(result.normalApproximation.method).toBe('normal_approximation')
    expect(analyzeDifferenceNormal([0, 10], [0, 12]).status).toBe('ok')
  })
})
