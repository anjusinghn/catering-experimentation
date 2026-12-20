import { describe, expect, it } from 'vitest'
import { describeSample, relativeLift, conversionDiagnostics } from '../../src/lib/statistics/descriptive'
import {
  analyzeDifferenceFromSummariesNormal,
  analyzeDifferenceFromSummariesWelchT,
  analyzeDifferenceNormal,
} from '../../src/lib/statistics/inference'
import { tostFromDifference } from '../../src/lib/statistics/tost'
import { noninferiorityFromDifference } from '../../src/lib/statistics/noninferiority'
import {
  FIXTURE_DETECTABLE,
  FIXTURE_EXPECTED,
  FIXTURE_PRECISE_ZERO,
  FIXTURE_TOLERANCE,
  FIXTURE_UNCERTAIN_ZERO,
} from '../../src/lib/statistics/fixtures'
import { welfordFromValues, sampleVariance } from '../../src/lib/statistics/welford'

describe('descriptive statistics', () => {
  it('uses Welford and matches textbook variance', () => {
    const xs = [1, 2, 3, 4, 5]
    const d = describeSample(xs)
    expect(d.n).toBe(5)
    expect(d.sum).toBe(15)
    expect(d.mean).toBe(3)
    expect(d.variance).toBeCloseTo(2.5, 12)
    expect(sampleVariance(welfordFromValues(xs))).toBeCloseTo(2.5, 12)
  })

  it('handles empty, single, all-zero, and nonfinite samples', () => {
    expect(describeSample([]).status).toBe('empty')
    expect(describeSample([4]).status).toBe('insufficient')
    expect(describeSample([0, 0, 0]).variance).toBe(0)
    expect(describeSample([1, Number.NaN]).status).toBe('nonfinite')
  })

  it('leaves relative lift undefined when control mean is zero', () => {
    expect(relativeLift(0, 1).status).toBe('undefined_control_mean')
    expect(relativeLift(10, 10.3).liftPct).toBeCloseTo(3, 12)
  })

  it('computes conversion and spend per purchaser', () => {
    const c = conversionDiagnostics([0, 0, 10, 30])
    expect(c.conversion).toBeCloseTo(0.5)
    expect(c.bookingsPerPurchaser).toBe(20)
    expect(c.bookingsPerIncluded).toBe(10)
  })
})

describe('math-spec fixtures', () => {
  it('reproduces the detectable-increase fixture', () => {
    const r = analyzeDifferenceFromSummariesNormal(
      {
        n: FIXTURE_DETECTABLE.nA,
        mean: FIXTURE_DETECTABLE.meanA,
        variance: FIXTURE_DETECTABLE.sdA ** 2,
      },
      {
        n: FIXTURE_DETECTABLE.nB,
        mean: FIXTURE_DETECTABLE.meanB,
        variance: FIXTURE_DETECTABLE.sdB ** 2,
      },
    )
    expect(r.effect).toBeCloseTo(FIXTURE_EXPECTED.detectable.effect, 12)
    expect(r.relativeLiftPct).toBeCloseTo(FIXTURE_EXPECTED.detectable.liftPct, 10)
    expect(r.se).toBeCloseTo(FIXTURE_EXPECTED.detectable.se, 7)
    expect(Math.abs((r.pTwoSided ?? 1) - FIXTURE_EXPECTED.detectable.p)).toBeLessThan(
      FIXTURE_TOLERANCE.p,
    )
    expect(r.ciLower).toBeCloseTo(FIXTURE_EXPECTED.detectable.ci95[0], 6)
    expect(r.ciUpper).toBeCloseTo(FIXTURE_EXPECTED.detectable.ci95[1], 6)
    expect(r.direction).toBe('positive')
    expect(r.method).toBe('normal_approximation')
  })

  it('does not establish equivalence for the uncertain-zero fixture', () => {
    const r = analyzeDifferenceFromSummariesNormal(
      {
        n: FIXTURE_UNCERTAIN_ZERO.nA,
        mean: FIXTURE_UNCERTAIN_ZERO.meanA,
        variance: FIXTURE_UNCERTAIN_ZERO.sdA ** 2,
      },
      {
        n: FIXTURE_UNCERTAIN_ZERO.nB,
        mean: FIXTURE_UNCERTAIN_ZERO.meanB,
        variance: FIXTURE_UNCERTAIN_ZERO.sdB ** 2,
      },
    )
    const t = tostFromDifference(r, 0.1)
    expect(t.ciLower).toBeCloseTo(FIXTURE_EXPECTED.uncertainZero.ci90[0], 6)
    expect(t.ciUpper).toBeCloseTo(FIXTURE_EXPECTED.uncertainZero.ci90[1], 6)
    expect(t.equivalent).toBe('not_established')
    expect(r.direction).toBe('unresolved')
  })

  it('establishes equivalence for the precise-zero fixture', () => {
    const r = analyzeDifferenceFromSummariesNormal(
      {
        n: FIXTURE_PRECISE_ZERO.nA,
        mean: FIXTURE_PRECISE_ZERO.meanA,
        variance: FIXTURE_PRECISE_ZERO.sdA ** 2,
      },
      {
        n: FIXTURE_PRECISE_ZERO.nB,
        mean: FIXTURE_PRECISE_ZERO.meanB,
        variance: FIXTURE_PRECISE_ZERO.sdB ** 2,
      },
    )
    const t = tostFromDifference(r, 0.1)
    expect(t.ciLower).toBeCloseTo(FIXTURE_EXPECTED.preciseZero.ci90[0], 6)
    expect(t.ciUpper).toBeCloseTo(FIXTURE_EXPECTED.preciseZero.ci90[1], 6)
    expect(t.equivalent).toBe('established')
  })
})

describe('inference edge cases and judgments', () => {
  it('refuses inference for n<2 and empty arms', () => {
    expect(analyzeDifferenceNormal([1], [2, 3]).status).toBe('insufficient_data')
    expect(analyzeDifferenceNormal([], [1, 2]).status).toBe('insufficient_data')
  })

  it('handles zero SE without NaN', () => {
    const r = analyzeDifferenceNormal([5, 5, 5], [5, 5, 5])
    expect(r.status).toBe('zero_standard_error')
    expect(r.pTwoSided).toBeNull()
    expect(r.ciLower).toBeNull()
    expect(r.ciUpper).toBeNull()
    expect(Number.isNaN(r.se ?? 0)).toBe(false)
  })

  it('keeps absolute effect when control mean is zero', () => {
    const r = analyzeDifferenceNormal([0, 0, 0, 0], [1, 1, 1, 2])
    expect(r.effect).toBeGreaterThan(0)
    expect(r.relativeLift).toBeNull()
  })

  it('supports unequal n and a single huge order', () => {
    const r = analyzeDifferenceNormal([1, 2, 3], [1, 2, 3, 10_000])
    expect(r.nA).toBe(3)
    expect(r.nB).toBe(4)
    expect(r.meanB).toBeGreaterThan(1000)
    expect(r.status).toBe('ok')
  })

  it('labels Welch-t separately from the normal approximation', () => {
    const n = analyzeDifferenceFromSummariesNormal(
      { n: 30, mean: 10, variance: 9 },
      { n: 28, mean: 11, variance: 10 },
    )
    const t = analyzeDifferenceFromSummariesWelchT(
      { n: 30, mean: 10, variance: 9 },
      { n: 28, mean: 11, variance: 10 },
    )
    expect(n.method).toBe('normal_approximation')
    expect(t.method).toBe('welch_t')
    expect(t.df).toBeGreaterThan(50)
    expect(t.pTwoSided).not.toBeNull()
  })

  it('keeps direction and equivalence independent', () => {
    const positiveEquivalent = analyzeDifferenceFromSummariesNormal(
      { n: 2_000_000, mean: 10, variance: 900 },
      { n: 2_000_000, mean: 10.04, variance: 900 },
    )
    expect(tostFromDifference(positiveEquivalent, 0.1).equivalent).toBe(
      'established',
    )

    const positiveNotEq = analyzeDifferenceFromSummariesNormal(
      { n: 200_000, mean: 10, variance: 900 },
      { n: 200_000, mean: 10.3, variance: 900 },
    )
    expect(positiveNotEq.direction).toBe('positive')
    expect(tostFromDifference(positiveNotEq, 0.1).equivalent).toBe(
      'not_established',
    )

    const negativeNotEq = analyzeDifferenceFromSummariesNormal(
      { n: 200_000, mean: 10.3, variance: 900 },
      { n: 200_000, mean: 10, variance: 900 },
    )
    expect(negativeNotEq.direction).toBe('negative')
    expect(tostFromDifference(negativeNotEq, 0.1).equivalent).toBe(
      'not_established',
    )
  })

  it('implements optional noninferiority without making it the primary rule', () => {
    const r = analyzeDifferenceFromSummariesNormal(
      { n: 2_000_000, mean: 10, variance: 900 },
      { n: 2_000_000, mean: 10, variance: 900 },
    )
    const ni = noninferiorityFromDifference(r, 0.1, {
      demonstrationConvention: true,
    })
    expect(ni.demonstrationConvention).toBe(true)
    expect(ni.judgment).toBe('noninferior')
  })
})
