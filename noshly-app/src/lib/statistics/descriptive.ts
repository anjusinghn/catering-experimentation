import {
  sampleStdDev,
  sampleVariance,
  welfordFromValues,
  type WelfordState,
} from './welford'

export type MaybeNumber = number | null

export interface DescriptiveStats {
  n: number
  sum: MaybeNumber
  mean: MaybeNumber
  variance: MaybeNumber
  stdDev: MaybeNumber
  status: 'ok' | 'empty' | 'insufficient' | 'nonfinite'
}

export function describeSample(values: readonly number[]): DescriptiveStats {
  if (values.length === 0) {
    return {
      n: 0,
      sum: null,
      mean: null,
      variance: null,
      stdDev: null,
      status: 'empty',
    }
  }
  for (const x of values) {
    if (!Number.isFinite(x)) {
      return {
        n: values.length,
        sum: null,
        mean: null,
        variance: null,
        stdDev: null,
        status: 'nonfinite',
      }
    }
  }
  const state = welfordFromValues(values)
  return describeFromWelford(state)
}

export function describeFromWelford(state: WelfordState): DescriptiveStats {
  if (state.n === 0) {
    return {
      n: 0,
      sum: null,
      mean: null,
      variance: null,
      stdDev: null,
      status: 'empty',
    }
  }
  const variance = sampleVariance(state)
  return {
    n: state.n,
    sum: state.mean * state.n,
    mean: state.mean,
    variance,
    stdDev: sampleStdDev(state),
    status: state.n < 2 ? 'insufficient' : 'ok',
  }
}

export function describeFromSummaries(input: {
  n: number
  mean: number
  variance: number
}): DescriptiveStats {
  if (!Number.isFinite(input.n) || !Number.isFinite(input.mean) || !Number.isFinite(input.variance)) {
    return {
      n: input.n,
      sum: null,
      mean: null,
      variance: null,
      stdDev: null,
      status: 'nonfinite',
    }
  }
  if (input.n <= 0) {
    return {
      n: 0,
      sum: null,
      mean: null,
      variance: null,
      stdDev: null,
      status: 'empty',
    }
  }
  if (input.variance < 0) {
    return {
      n: input.n,
      sum: null,
      mean: null,
      variance: null,
      stdDev: null,
      status: 'nonfinite',
    }
  }
  return {
    n: input.n,
    sum: input.mean * input.n,
    mean: input.mean,
    variance: input.n < 2 ? null : input.variance,
    stdDev: input.n < 2 ? null : Math.sqrt(input.variance),
    status: input.n < 2 ? 'insufficient' : 'ok',
  }
}

export interface ConversionDiagnostics {
  purchasingVisitors: number
  includedVisitors: number
  conversion: MaybeNumber
  bookingsPerPurchaser: MaybeNumber
  bookingsPerIncluded: MaybeNumber
}

export function conversionDiagnostics(
  outcomesUsd: readonly number[],
): ConversionDiagnostics {
  const included = outcomesUsd.length
  let purchasers = 0
  let bookings = 0
  for (const y of outcomesUsd) {
    if (!Number.isFinite(y)) {
      return {
        purchasingVisitors: 0,
        includedVisitors: included,
        conversion: null,
        bookingsPerPurchaser: null,
        bookingsPerIncluded: null,
      }
    }
    bookings += y
    if (y > 0) purchasers += 1
  }
  return {
    purchasingVisitors: purchasers,
    includedVisitors: included,
    conversion: included === 0 ? null : purchasers / included,
    bookingsPerPurchaser: purchasers === 0 ? null : bookings / purchasers,
    bookingsPerIncluded: included === 0 ? null : bookings / included,
  }
}

export function centsToUsd(cents: number): number {
  return cents / 100
}

export function relativeLift(
  meanA: number | null,
  meanB: number | null,
): { lift: MaybeNumber; liftPct: MaybeNumber; status: 'ok' | 'undefined_control_mean' | 'insufficient' } {
  if (meanA == null || meanB == null) {
    return { lift: null, liftPct: null, status: 'insufficient' }
  }
  if (meanA === 0) {
    return { lift: null, liftPct: null, status: 'undefined_control_mean' }
  }
  const lift = (meanB - meanA) / meanA
  return { lift, liftPct: 100 * lift, status: 'ok' }
}
