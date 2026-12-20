import { inverseNormalCdf } from './normal'
import { prospectivePower } from './power'

export interface SampleSizeResult {
  status: 'ok' | 'unavailable'
  nPerArm: number | null
  method: 'equal_allocation_formula' | 'numerical_power_search'
  configuredTargetPerArm: number
  notes: string[]
}

/** Frozen v1 configured target — never overwritten by the calculator. */
export const V1_SAMPLE_TARGET_PER_ARM = 157_000

export function equalAllocationSampleSize(input: {
  sigma: number
  effect: number
  alpha?: number
  power?: number
}): SampleSizeResult {
  const alpha = input.alpha ?? 0.05
  const power = input.power ?? 0.8
  const notes = [
    'Halving the detectable effect approximately quadruples required n.',
    'Doubling the standard deviation approximately quadruples required n.',
    `Calculated n is a planning recommendation; the frozen configured target remains ${V1_SAMPLE_TARGET_PER_ARM} per arm.`,
  ]
  if (
    ![input.sigma, input.effect, alpha, power].every(Number.isFinite) ||
    input.sigma < 0 ||
    input.effect === 0 ||
    alpha <= 0 ||
    alpha >= 1 ||
    power <= 0 ||
    power >= 1
  ) {
    return {
      status: 'unavailable',
      nPerArm: null,
      method: 'equal_allocation_formula',
      configuredTargetPerArm: V1_SAMPLE_TARGET_PER_ARM,
      notes: [...notes, 'Invalid sample-size inputs.'],
    }
  }
  const zA = inverseNormalCdf(1 - alpha / 2)
  const zB = inverseNormalCdf(power)
  const n =
    (2 * input.sigma ** 2 * (zA + zB) ** 2) / input.effect ** 2
  return {
    status: 'ok',
    nPerArm: n,
    method: 'equal_allocation_formula',
    configuredTargetPerArm: V1_SAMPLE_TARGET_PER_ARM,
    notes,
  }
}

export function numericalSampleSize(input: {
  effect: number
  varianceA: number
  varianceB: number
  allocationA: number
  allocationB: number
  alpha?: number
  power?: number
}): SampleSizeResult {
  const alpha = input.alpha ?? 0.05
  const targetPower = input.power ?? 0.8
  const notes = [
    'Numerical search on the two-sided normal power function.',
    `Frozen configured target remains ${V1_SAMPLE_TARGET_PER_ARM} per arm.`,
  ]
  if (
    input.allocationA <= 0 ||
    input.allocationB <= 0 ||
    input.effect === 0
  ) {
    return {
      status: 'unavailable',
      nPerArm: null,
      method: 'numerical_power_search',
      configuredTargetPerArm: V1_SAMPLE_TARGET_PER_ARM,
      notes: [...notes, 'Zero allocation or zero target effect.'],
    }
  }
  let lo = 2
  let hi = 2
  for (let i = 0; i < 40; i++) {
    const nA = hi * input.allocationA
    const nB = hi * input.allocationB
    const p = prospectivePower({
      effect: input.effect,
      varianceA: input.varianceA,
      varianceB: input.varianceB,
      nA,
      nB,
      alpha,
    }).power
    if (p != null && p >= targetPower) break
    hi *= 2
    if (hi > 1e12) {
      return {
        status: 'unavailable',
        nPerArm: null,
        method: 'numerical_power_search',
        configuredTargetPerArm: V1_SAMPLE_TARGET_PER_ARM,
        notes: [...notes, 'Search did not converge.'],
      }
    }
  }
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi)
    const p = prospectivePower({
      effect: input.effect,
      varianceA: input.varianceA,
      varianceB: input.varianceB,
      nA: mid * input.allocationA,
      nB: mid * input.allocationB,
      alpha,
    }).power
    if (p != null && p >= targetPower) hi = mid
    else lo = mid
  }
  return {
    status: 'ok',
    nPerArm: hi,
    method: 'numerical_power_search',
    configuredTargetPerArm: V1_SAMPLE_TARGET_PER_ARM,
    notes,
  }
}

export function minimumDetectableEffect(input: {
  sigma: number
  nPerArm: number
  alpha?: number
  power?: number
}): { status: 'ok' | 'unavailable'; mde: number | null } {
  const alpha = input.alpha ?? 0.05
  const power = input.power ?? 0.8
  if (input.nPerArm <= 0 || input.sigma < 0) {
    return { status: 'unavailable', mde: null }
  }
  const zA = inverseNormalCdf(1 - alpha / 2)
  const zB = inverseNormalCdf(power)
  const mde =
    Math.sqrt((2 * input.sigma ** 2) / input.nPerArm) * (zA + zB)
  return { status: 'ok', mde }
}
