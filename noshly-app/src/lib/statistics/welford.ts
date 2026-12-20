/**
 * Welford online algorithm for sample mean and variance.
 * Numerically stable for large n and mixed spend/zeros.
 */

export interface WelfordState {
  n: number
  mean: number
  m2: number
}

export function createWelford(): WelfordState {
  return { n: 0, mean: 0, m2: 0 }
}

export function welfordPush(state: WelfordState, x: number): WelfordState {
  if (!Number.isFinite(x)) {
    throw new Error('nonfinite observation')
  }
  const n = state.n + 1
  const delta = x - state.mean
  const mean = state.mean + delta / n
  const m2 = state.m2 + delta * (x - mean)
  return { n, mean, m2 }
}

export function welfordFromValues(values: readonly number[]): WelfordState {
  let state = createWelford()
  for (const x of values) state = welfordPush(state, x)
  return state
}

export function sampleVariance(state: WelfordState): number | null {
  if (state.n < 2) return null
  return state.m2 / (state.n - 1)
}

export function sampleStdDev(state: WelfordState): number | null {
  const v = sampleVariance(state)
  return v == null ? null : Math.sqrt(v)
}
