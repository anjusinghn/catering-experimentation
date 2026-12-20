/**
 * Student t distribution via regularized incomplete beta.
 * Implemented locally so core inference does not depend on a stats package.
 * Normal approximation results must never be labeled as Welch-t results.
 */

import { regularizedBeta } from './gamma-beta'
import { inverseNormalCdf } from './normal'

export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(df) || df <= 0) return Number.NaN
  if (t === 0) return 0.5
  const x = df / (df + t * t)
  const ib = regularizedBeta(x, df / 2, 0.5)
  if (t > 0) return 1 - 0.5 * ib
  return 0.5 * ib
}

export function studentTSurvival(t: number, df: number): number {
  const cdf = studentTCdf(t, df)
  return Number.isFinite(cdf) ? 1 - cdf : Number.NaN
}

export function studentTTwoSidedP(tAbs: number, df: number): number {
  if (!Number.isFinite(tAbs) || !Number.isFinite(df) || df <= 0) return Number.NaN
  return 2 * studentTSurvival(Math.abs(tAbs), df)
}

/**
 * Inverse CDF (quantile) via bisection on studentTCdf.
 */
export function inverseStudentT(p: number, df: number): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1 || !Number.isFinite(df) || df <= 0) {
    return Number.NaN
  }
  if (p === 0.5) return 0
  // Start from a normal quantile and expand the bracket.
  let hi = Math.max(8, Math.abs(inverseNormalCdf(p)) * 2 + 2)
  let lo = -hi
  while (studentTCdf(lo, df) > p) {
    lo *= 2
    if (lo < -1e8) break
  }
  while (studentTCdf(hi, df) < p) {
    hi *= 2
    if (hi > 1e8) break
  }
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi)
    if (studentTCdf(mid, df) < p) lo = mid
    else hi = mid
  }
  return 0.5 * (lo + hi)
}
