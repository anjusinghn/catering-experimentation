import { describe, expect, it } from 'vitest'
import {
  inverseNormalCdf,
  normalCdf,
  normalPdf,
  normalSurvival,
  twoSidedNormalP,
} from '../../src/lib/statistics/normal'
import {
  inverseStudentT,
  studentTCdf,
  studentTTwoSidedP,
} from '../../src/lib/statistics/student-t'
import { chiSquareCdf, chiSquareSurvival } from '../../src/lib/statistics/gamma-beta'

describe('normal distribution utilities', () => {
  it('matches trusted CDF / density references', () => {
    expect(normalPdf(0)).toBeCloseTo(0.3989422804, 9)
    expect(normalCdf(0)).toBe(0.5)
    expect(normalCdf(1.95996398454)).toBeCloseTo(0.975, 6)
    expect(normalCdf(-1.64485362695)).toBeCloseTo(0.05, 6)
    expect(normalSurvival(1.95996398454)).toBeCloseTo(0.025, 6)
  })

  it('is symmetric and monotone', () => {
    for (const z of [0.2, 1, 2.5, 4]) {
      expect(normalCdf(z) + normalCdf(-z)).toBeCloseTo(1, 10)
      expect(normalSurvival(z)).toBeCloseTo(1 - normalCdf(z), 12)
    }
    expect(normalCdf(-1)).toBeLessThan(normalCdf(0))
    expect(normalCdf(0)).toBeLessThan(normalCdf(1))
  })

  it('keeps extreme-tail survival without cancellation collapse', () => {
    const s = normalSurvival(8)
    expect(s).toBeGreaterThan(0)
    expect(s).toBeLessThan(1e-14)
    expect(twoSidedNormalP(8)).toBeCloseTo(2 * s, 20)
  })

  it('inverts CDF consistently and rejects invalid probabilities', () => {
    expect(Number.isNaN(inverseNormalCdf(0))).toBe(true)
    expect(Number.isNaN(inverseNormalCdf(1))).toBe(true)
    expect(Number.isNaN(inverseNormalCdf(-0.1))).toBe(true)
    expect(inverseNormalCdf(0.975)).toBeCloseTo(1.95996398454, 7)
    expect(inverseNormalCdf(0.95)).toBeCloseTo(1.64485362695, 7)
    expect(inverseNormalCdf(0.8)).toBeCloseTo(0.84162123357, 7)
    for (const p of [0.01, 0.1, 0.5, 0.9, 0.99]) {
      expect(normalCdf(inverseNormalCdf(p))).toBeCloseTo(p, 8)
    }
  })
})

describe('student t and chi-square references', () => {
  it('approaches the normal as df grows', () => {
    expect(studentTCdf(1.96, 1e6)).toBeCloseTo(normalCdf(1.96), 4)
  })

  it('matches a known t quantile and two-sided p', () => {
    expect(inverseStudentT(0.975, 10)).toBeCloseTo(2.22813885, 4)
    expect(studentTTwoSidedP(2.22813885, 10)).toBeCloseTo(0.05, 3)
  })

  it('matches chi-square critical values', () => {
    expect(chiSquareCdf(3.84145882069, 1)).toBeCloseTo(0.95, 4)
    expect(chiSquareSurvival(5.99146454711, 2)).toBeCloseTo(0.05, 4)
  })
})
