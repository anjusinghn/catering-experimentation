import type { DifferenceResult } from './inference'
import { inverseNormalCdf } from './normal'
import { inverseStudentT } from './student-t'

export type NoninferiorityJudgment =
  | 'noninferior'
  | 'not_shown'
  | 'unavailable'

export interface NoninferiorityResult {
  method: 'normal_approximation' | 'welch_t'
  status: DifferenceResult['status']
  margin: number
  alpha: number
  lowerBound: number | null
  judgment: NoninferiorityJudgment
  demonstrationConvention: boolean
  notes: string[]
}

/**
 * One-sided noninferiority: H0: delta <= -margin vs H1: delta > -margin.
 * Established when the one-sided (1-alpha) lower confidence bound exceeds -margin.
 *
 * Demonstration convention: the numeric margin may equal the frozen
 * equivalence margin ($0.10), but this is not the primary v1 decision rule.
 */
export function noninferiorityFromDifference(
  diff: DifferenceResult,
  margin: number,
  options: { demonstrationConvention?: boolean } = {},
): NoninferiorityResult {
  const notes = [
    'Noninferiority asks whether B is not unacceptably worse than A.',
    'It is a separate optional analysis, not the frozen v1 primary stopping rule.',
    'Superiority, practical equivalence, and noninferiority are distinct judgments.',
  ]
  if (options.demonstrationConvention) {
    notes.push(
      'Using $0.10 as a demonstration noninferiority margin matching the numeric equivalence margin. This value was not independently frozen as a v1 noninferiority hypothesis.',
    )
  }
  if (diff.status !== 'ok' || diff.effect == null || diff.se == null || diff.se === 0) {
    return {
      method: diff.method,
      status: diff.status,
      margin,
      alpha: diff.alpha,
      lowerBound: null,
      judgment: 'unavailable',
      demonstrationConvention: Boolean(options.demonstrationConvention),
      notes: [...notes, 'Insufficient data for noninferiority.'],
    }
  }
  let crit: number
  if (diff.method === 'normal_approximation') {
    crit = inverseNormalCdf(1 - diff.alpha)
  } else {
    if (diff.df == null) {
      return {
        method: diff.method,
        status: 'insufficient_data',
        margin,
        alpha: diff.alpha,
        lowerBound: null,
        judgment: 'unavailable',
        demonstrationConvention: Boolean(options.demonstrationConvention),
        notes,
      }
    }
    crit = inverseStudentT(1 - diff.alpha, diff.df)
  }
  const lowerBound = diff.effect - crit * diff.se
  return {
    method: diff.method,
    status: 'ok',
    margin,
    alpha: diff.alpha,
    lowerBound,
    judgment: lowerBound > -margin ? 'noninferior' : 'not_shown',
    demonstrationConvention: Boolean(options.demonstrationConvention),
    notes,
  }
}
