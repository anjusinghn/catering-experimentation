import { describeFromSummaries, describeSample, relativeLift } from './descriptive'
import { inverseNormalCdf, twoSidedNormalP } from './normal'
import { inverseStudentT, studentTTwoSidedP } from './student-t'

export type InferenceStatus =
  | 'ok'
  | 'insufficient_data'
  | 'zero_standard_error'
  | 'nonfinite'

export type DirectionJudgment = 'positive' | 'negative' | 'unresolved'

export interface ArmSummaryInput {
  n: number
  mean: number
  variance: number
}

export interface DifferenceResult {
  method: 'normal_approximation' | 'welch_t'
  status: InferenceStatus
  nA: number
  nB: number
  meanA: number | null
  meanB: number | null
  varianceA: number | null
  varianceB: number | null
  effect: number | null
  relativeLift: number | null
  relativeLiftPct: number | null
  se: number | null
  statistic: number | null
  df: number | null
  alpha: number
  pTwoSided: number | null
  ciLevel: number
  ciLower: number | null
  ciUpper: number | null
  direction: DirectionJudgment | null
  notes: string[]
}

function welchComponents(a: ArmSummaryInput, b: ArmSummaryInput) {
  const vA = a.variance / a.n
  const vB = b.variance / b.n
  const se = Math.sqrt(vA + vB)
  const dfNum = (vA + vB) ** 2
  const dfDen = vA ** 2 / (a.n - 1) + vB ** 2 / (b.n - 1)
  const df = dfDen === 0 ? null : dfNum / dfDen
  return { vA, vB, se, df }
}

function directionFromCi(
  lower: number | null,
  upper: number | null,
): DirectionJudgment | null {
  if (lower == null || upper == null) return null
  if (lower > 0) return 'positive'
  if (upper < 0) return 'negative'
  return 'unresolved'
}

function emptyResult(
  method: DifferenceResult['method'],
  alpha: number,
  ciLevel: number,
  status: InferenceStatus,
  nA: number,
  nB: number,
  notes: string[],
): DifferenceResult {
  return {
    method,
    status,
    nA,
    nB,
    meanA: null,
    meanB: null,
    varianceA: null,
    varianceB: null,
    effect: null,
    relativeLift: null,
    relativeLiftPct: null,
    se: null,
    statistic: null,
    df: null,
    alpha,
    pTwoSided: null,
    ciLevel,
    ciLower: null,
    ciUpper: null,
    direction: null,
    notes,
  }
}

function inferFromSummaries(
  a: ArmSummaryInput,
  b: ArmSummaryInput,
  alpha: number,
  method: DifferenceResult['method'],
): DifferenceResult {
  const ciLevel = 1 - alpha
  const notes: string[] = []
  const da = describeFromSummaries(a)
  const db = describeFromSummaries(b)
  if (da.status === 'nonfinite' || db.status === 'nonfinite') {
    return emptyResult(method, alpha, ciLevel, 'nonfinite', a.n, b.n, [
      'Nonfinite mean, variance, or sample size.',
    ])
  }
  if (a.n < 2 || b.n < 2) {
    return {
      ...emptyResult(method, alpha, ciLevel, 'insufficient_data', a.n, b.n, [
        'Each arm needs at least two mature included visitors.',
      ]),
      meanA: da.mean,
      meanB: db.mean,
    }
  }

  const effect = b.mean - a.mean
  const lift = relativeLift(a.mean, b.mean)
  const { se, df } = welchComponents(a, b)

  if (se === 0) {
    notes.push(
      'Standard error is zero: both arms have zero sample variance. Inference p/CI are not invented; the effect is reported as a point comparison.',
    )
    return {
      method,
      status: 'zero_standard_error',
      nA: a.n,
      nB: b.n,
      meanA: a.mean,
      meanB: b.mean,
      varianceA: a.variance,
      varianceB: b.variance,
      effect,
      relativeLift: lift.lift,
      relativeLiftPct: lift.liftPct,
      se: 0,
      statistic: null,
      df,
      alpha,
      pTwoSided: null,
      ciLevel,
      ciLower: null,
      ciUpper: null,
      direction: 'unresolved',
      notes,
    }
  }

  const statistic = effect / se
  let p: number
  let crit: number
  if (method === 'normal_approximation') {
    p = twoSidedNormalP(statistic)
    crit = inverseNormalCdf(1 - alpha / 2)
    notes.push(
      'Large-sample normal approximation. Not an exact Welch t result.',
    )
  } else {
    if (df == null || !Number.isFinite(df)) {
      return emptyResult(method, alpha, ciLevel, 'insufficient_data', a.n, b.n, [
        'Welch-Satterthwaite df could not be computed.',
      ])
    }
    p = studentTTwoSidedP(statistic, df)
    crit = inverseStudentT(1 - alpha / 2, df)
    notes.push(
      'Welch t reference using Student t CDF/quantile with Satterthwaite df.',
    )
  }

  const half = crit * se
  const ciLower = effect - half
  const ciUpper = effect + half
  if (lift.status === 'undefined_control_mean') {
    notes.push(
      'Control mean is zero; relative lift is undefined. Absolute effect is retained.',
    )
  }

  return {
    method,
    status: 'ok',
    nA: a.n,
    nB: b.n,
    meanA: a.mean,
    meanB: b.mean,
    varianceA: a.variance,
    varianceB: b.variance,
    effect,
    relativeLift: lift.lift,
    relativeLiftPct: lift.liftPct,
    se,
    statistic,
    df,
    alpha,
    pTwoSided: p,
    ciLevel,
    ciLower,
    ciUpper,
    direction: directionFromCi(ciLower, ciUpper),
    notes,
  }
}

export function analyzeDifferenceNormal(
  outcomesA: readonly number[],
  outcomesB: readonly number[],
  alpha = 0.05,
): DifferenceResult {
  const a = describeSample(outcomesA)
  const b = describeSample(outcomesB)
  if (a.status === 'nonfinite' || b.status === 'nonfinite') {
    return emptyResult(
      'normal_approximation',
      alpha,
      1 - alpha,
      'nonfinite',
      a.n,
      b.n,
      ['Nonfinite visitor outcome.'],
    )
  }
  if (a.mean == null || b.mean == null || a.variance == null || b.variance == null) {
    return emptyResult(
      'normal_approximation',
      alpha,
      1 - alpha,
      a.n === 0 || b.n === 0 ? 'insufficient_data' : 'insufficient_data',
      a.n,
      b.n,
      ['Empty sample or fewer than two observations in an arm.'],
    )
  }
  return inferFromSummaries(
    { n: a.n, mean: a.mean, variance: a.variance },
    { n: b.n, mean: b.mean, variance: b.variance },
    alpha,
    'normal_approximation',
  )
}

export function analyzeDifferenceWelchT(
  outcomesA: readonly number[],
  outcomesB: readonly number[],
  alpha = 0.05,
): DifferenceResult {
  const a = describeSample(outcomesA)
  const b = describeSample(outcomesB)
  if (
    a.mean == null ||
    b.mean == null ||
    a.variance == null ||
    b.variance == null
  ) {
    return emptyResult(
      'welch_t',
      alpha,
      1 - alpha,
      'insufficient_data',
      a.n,
      b.n,
      ['Empty sample or fewer than two observations in an arm.'],
    )
  }
  return inferFromSummaries(
    { n: a.n, mean: a.mean, variance: a.variance },
    { n: b.n, mean: b.mean, variance: b.variance },
    alpha,
    'welch_t',
  )
}

export function analyzeDifferenceFromSummariesNormal(
  a: ArmSummaryInput,
  b: ArmSummaryInput,
  alpha = 0.05,
): DifferenceResult {
  return inferFromSummaries(a, b, alpha, 'normal_approximation')
}

export function analyzeDifferenceFromSummariesWelchT(
  a: ArmSummaryInput,
  b: ArmSummaryInput,
  alpha = 0.05,
): DifferenceResult {
  return inferFromSummaries(a, b, alpha, 'welch_t')
}

/** Equivalence CI level for TOST is 1 - 2*alpha (90% when alpha=0.05). */
export function equivalenceCiLevel(alpha: number): number {
  return 1 - 2 * alpha
}
