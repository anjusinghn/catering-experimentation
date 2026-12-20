import { chiSquareSurvival, logGamma } from './gamma-beta'
import { mulberry32 } from './prng'

export const SRM_ALPHA = 0.001
export const SRM_POLICY_VERSION = 'srm-chi2-0.001-v1'

export type SrmStatus =
  | 'ok'
  | 'mismatch'
  | 'unavailable'
  | 'invalid'
  | 'small_expected'

export interface CategoryCount {
  key: string
  observed: number
  probability: number
}

export interface SrmResult {
  status: SrmStatus
  method: 'chi_square' | 'exact_binomial' | 'monte_carlo_multinomial' | 'none'
  categories: Array<{
    key: string
    observed: number
    expected: number | null
    probability: number
  }>
  chiSquare: number | null
  df: number | null
  pValue: number | null
  alpha: number
  notes: string[]
}

function logChoose(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1)
}

function binomialPmf(n: number, k: number, p: number): number {
  if (k < 0 || k > n) return 0
  if (p <= 0) return k === 0 ? 1 : 0
  if (p >= 1) return k === n ? 1 : 0
  return Math.exp(
    logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p),
  )
}

function exactBinomialTwoSided(n: number, k: number, p: number): number {
  const observed = binomialPmf(n, k, p)
  let sum = 0
  for (let i = 0; i <= n; i++) {
    const pi = binomialPmf(n, i, p)
    if (pi <= observed + 1e-15) sum += pi
  }
  return Math.min(1, sum)
}

function monteCarloMultinomialP(
  observed: number[],
  probabilities: number[],
  n: number,
  draws: number,
  seed: number,
): number {
  const rng = mulberry32(seed)
  const expected = probabilities.map((p) => n * p)
  const obsX2 = observed.reduce((s, o, i) => {
    const e = expected[i]!
    return e > 0 ? s + (o - e) ** 2 / e : s
  }, 0)
  let ge = 0
  for (let d = 0; d < draws; d++) {
    const counts = probabilities.map(() => 0)
    for (let i = 0; i < n; i++) {
      const u = rng()
      let acc = 0
      let chosen = probabilities.length - 1
      for (let c = 0; c < probabilities.length; c++) {
        acc += probabilities[c]!
        if (u < acc) {
          chosen = c
          break
        }
      }
      counts[chosen]! += 1
    }
    const x2 = counts.reduce((s, o, i) => {
      const e = expected[i]!
      return e > 0 ? s + (o - e) ** 2 / e : s
    }, 0)
    if (x2 + 1e-12 >= obsX2) ge += 1
  }
  return (ge + 1) / (draws + 1)
}

export function sampleRatioMismatch(
  categories: readonly CategoryCount[],
  options: { alpha?: number; seed?: number } = {},
): SrmResult {
  const alpha = options.alpha ?? SRM_ALPHA
  const notes = [
    `SRM diagnostic threshold ${alpha} is an engineering choice (${SRM_POLICY_VERSION}), not a value from the frozen v1 JSON.`,
    'Do not delete visitors to make the split look balanced.',
  ]

  if (categories.length === 0) {
    return {
      status: 'unavailable',
      method: 'none',
      categories: [],
      chiSquare: null,
      df: null,
      pValue: null,
      alpha,
      notes: [...notes, 'Empty category list.'],
    }
  }

  for (const c of categories) {
    if (
      !Number.isFinite(c.observed) ||
      !Number.isInteger(c.observed) ||
      c.observed < 0 ||
      !Number.isFinite(c.probability) ||
      c.probability < 0
    ) {
      return {
        status: 'invalid',
        method: 'none',
        categories: [],
        chiSquare: null,
        df: null,
        pValue: null,
        alpha,
        notes: [...notes, 'Invalid counts or probabilities.'],
      }
    }
  }

  const active = categories.filter((c) => c.probability > 0)
  const pSum = active.reduce((s, c) => s + c.probability, 0)
  if (active.length < 2 || pSum <= 0) {
    return {
      status: 'unavailable',
      method: 'none',
      categories: categories.map((c) => ({
        ...c,
        expected: null,
      })),
      chiSquare: null,
      df: null,
      pValue: null,
      alpha,
      notes: [...notes, 'Need at least two positive-probability categories.'],
    }
  }

  const n = categories.reduce((s, c) => s + c.observed, 0)
  if (n === 0) {
    return {
      status: 'unavailable',
      method: 'none',
      categories: active.map((c) => ({
        key: c.key,
        observed: c.observed,
        expected: 0,
        probability: c.probability / pSum,
      })),
      chiSquare: null,
      df: null,
      pValue: null,
      alpha,
      notes: [...notes, 'Empty population.'],
    }
  }

  const normalized = active.map((c) => ({
    ...c,
    probability: c.probability / pSum,
  }))
  const expected = normalized.map((c) => n * c.probability)
  const minExpected = Math.min(...expected)
  const chiSquare = normalized.reduce((s, c, i) => {
    const e = expected[i]!
    return s + (c.observed - e) ** 2 / e
  }, 0)
  const df = normalized.length - 1
  const displayCats = normalized.map((c, i) => ({
    key: c.key,
    observed: c.observed,
    expected: expected[i]!,
    probability: c.probability,
  }))

  if (minExpected < 5) {
    notes.push(
      'Some expected counts are < 5; chi-square approximation is unsuitable. Using an exact or simulated reference.',
    )
    if (normalized.length === 2) {
      const pValue = exactBinomialTwoSided(
        n,
        normalized[0]!.observed,
        normalized[0]!.probability,
      )
      return {
        status: pValue < alpha ? 'mismatch' : 'ok',
        method: 'exact_binomial',
        categories: displayCats,
        chiSquare,
        df,
        pValue,
        alpha,
        notes,
      }
    }
    const pValue = monteCarloMultinomialP(
      normalized.map((c) => c.observed),
      normalized.map((c) => c.probability),
      n,
      20_000,
      options.seed ?? 1,
    )
    return {
      status: pValue < alpha ? 'mismatch' : 'ok',
      method: 'monte_carlo_multinomial',
      categories: displayCats,
      chiSquare,
      df,
      pValue,
      alpha,
      notes,
    }
  }

  const pValue = chiSquareSurvival(chiSquare, df)
  return {
    status: pValue < alpha ? 'mismatch' : 'ok',
    method: 'chi_square',
    categories: displayCats,
    chiSquare,
    df,
    pValue,
    alpha,
    notes,
  }
}

export function bucketingSrm(
  counts: { A: number; B: number; OUT: number },
  trafficFraction: number,
  pA: number,
  pB: number,
): SrmResult {
  return sampleRatioMismatch([
    { key: 'A', observed: counts.A, probability: trafficFraction * pA },
    { key: 'B', observed: counts.B, probability: trafficFraction * pB },
    { key: 'OUT', observed: counts.OUT, probability: 1 - trafficFraction },
  ])
}

export function inclusionSrm(
  includedA: number,
  includedB: number,
  pA: number,
  pB: number,
): SrmResult {
  return sampleRatioMismatch([
    { key: 'A', observed: includedA, probability: pA },
    { key: 'B', observed: includedB, probability: pB },
  ])
}

export function rateOrNull(num: number, den: number): number | null {
  if (den === 0) return null
  return num / den
}
