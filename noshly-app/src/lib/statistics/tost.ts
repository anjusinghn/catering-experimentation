import type { DifferenceResult } from './inference'
import { inverseNormalCdf } from './normal'
import { inverseStudentT } from './student-t'

export type EquivalenceJudgment = 'established' | 'not_established' | 'unavailable'

export interface TostResult {
  method: 'normal_approximation' | 'welch_t'
  status: DifferenceResult['status']
  epsilon: number
  alpha: number
  ciLevel: number
  lowerBound: number
  upperBound: number
  ciLower: number | null
  ciUpper: number | null
  rejectLowerNull: boolean | null
  rejectUpperNull: boolean | null
  equivalent: EquivalenceJudgment
  notes: string[]
}

/**
 * Two one-sided tests via the equivalence confidence interval.
 * H0L: delta <= -epsilon; H0U: delta >= epsilon.
 * Equivalence is established only if the (1-2*alpha) CI lies strictly inside (-eps, eps).
 */
export function tostFromDifference(
  diff: DifferenceResult,
  epsilon: number,
): TostResult {
  const alpha = diff.alpha
  const ciLevel = 1 - 2 * alpha
  const notes = [
    'Practical equivalence is not a proof of exactly zero effect.',
    'A nonsignificant difference test is not evidence of equivalence.',
    `Lower null: delta <= -${epsilon}. Upper null: delta >= ${epsilon}.`,
  ]
  if (!Number.isFinite(epsilon) || epsilon <= 0) {
    return {
      method: diff.method,
      status: 'nonfinite',
      epsilon,
      alpha,
      ciLevel,
      lowerBound: -epsilon,
      upperBound: epsilon,
      ciLower: null,
      ciUpper: null,
      rejectLowerNull: null,
      rejectUpperNull: null,
      equivalent: 'unavailable',
      notes: [...notes, 'Equivalence margin must be a positive finite number.'],
    }
  }
  if (diff.status !== 'ok' || diff.effect == null || diff.se == null || diff.se === 0) {
    return {
      method: diff.method,
      status: diff.status,
      epsilon,
      alpha,
      ciLevel,
      lowerBound: -epsilon,
      upperBound: epsilon,
      ciLower: null,
      ciUpper: null,
      rejectLowerNull: null,
      rejectUpperNull: null,
      equivalent: 'unavailable',
      notes: [...notes, 'Insufficient data for TOST.'],
    }
  }

  let crit: number
  if (diff.method === 'normal_approximation') {
    crit = inverseNormalCdf(1 - alpha)
  } else {
    if (diff.df == null) {
      return {
        method: diff.method,
        status: 'insufficient_data',
        epsilon,
        alpha,
        ciLevel,
        lowerBound: -epsilon,
        upperBound: epsilon,
        ciLower: null,
        ciUpper: null,
        rejectLowerNull: null,
        rejectUpperNull: null,
        equivalent: 'unavailable',
        notes: [...notes, 'Welch df missing for t-based TOST.'],
      }
    }
    crit = inverseStudentT(1 - alpha, diff.df)
  }

  const ciLower = diff.effect - crit * diff.se
  const ciUpper = diff.effect + crit * diff.se
  const rejectLowerNull = ciLower > -epsilon
  const rejectUpperNull = ciUpper < epsilon
  const established = rejectLowerNull && rejectUpperNull

  return {
    method: diff.method,
    status: 'ok',
    epsilon,
    alpha,
    ciLevel,
    lowerBound: -epsilon,
    upperBound: epsilon,
    ciLower,
    ciUpper,
    rejectLowerNull,
    rejectUpperNull,
    equivalent: established ? 'established' : 'not_established',
    notes,
  }
}
