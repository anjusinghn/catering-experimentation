import { inverseNormalCdf, normalCdf } from './normal'

export interface EquivalencePowerResult {
  status: 'ok' | 'unavailable' | 'zero_power'
  sePlan: number | null
  lowerAcceptance: number | null
  upperAcceptance: number | null
  power: number | null
  notes: string[]
}

export function equivalencePower(input: {
  effect: number
  varianceA: number
  varianceB: number
  nA: number
  nB: number
  epsilon: number
  alpha?: number
}): EquivalencePowerResult {
  const alpha = input.alpha ?? 0.05
  const notes = [
    'Equivalence power is the probability the estimated effect falls in the TOST acceptance region.',
    'Establishing equivalence within ±ε can require much more data than detecting a larger superiority effect.',
  ]
  if (
    input.nA <= 0 ||
    input.nB <= 0 ||
    input.epsilon <= 0 ||
    input.varianceA < 0 ||
    input.varianceB < 0
  ) {
    return {
      status: 'unavailable',
      sePlan: null,
      lowerAcceptance: null,
      upperAcceptance: null,
      power: null,
      notes: [...notes, 'Invalid equivalence-power inputs.'],
    }
  }
  const sePlan = Math.sqrt(input.varianceA / input.nA + input.varianceB / input.nB)
  if (sePlan === 0) {
    const inside =
      input.effect > -input.epsilon && input.effect < input.epsilon
    return {
      status: 'ok',
      sePlan: 0,
      lowerAcceptance: -input.epsilon,
      upperAcceptance: input.epsilon,
      power: inside ? 1 : 0,
      notes,
    }
  }
  const zE = inverseNormalCdf(1 - alpha)
  const L = -input.epsilon + zE * sePlan
  const U = input.epsilon - zE * sePlan
  if (L >= U) {
    return {
      status: 'zero_power',
      sePlan,
      lowerAcceptance: L,
      upperAcceptance: U,
      power: 0,
      notes: [...notes, 'Acceptance region is empty at this sample size.'],
    }
  }
  const power =
    normalCdf((U - input.effect) / sePlan) -
    normalCdf((L - input.effect) / sePlan)
  return {
    status: 'ok',
    sePlan,
    lowerAcceptance: L,
    upperAcceptance: U,
    power,
    notes,
  }
}

export function equalAllocationEquivalenceSampleSize(input: {
  sigma: number
  epsilon: number
  alpha?: number
  power?: number
}): { status: 'ok' | 'unavailable'; nPerArm: number | null; notes: string[] } {
  const alpha = input.alpha ?? 0.05
  const power = input.power ?? 0.8
  const notes = [
    'Equal-allocation, equal-variance, d=0 known-variance formula:',
    'n = 2 sigma^2 (z_{1-alpha} + z_{1-beta/2})^2 / epsilon^2',
  ]
  if (input.sigma < 0 || input.epsilon <= 0) {
    return { status: 'unavailable', nPerArm: null, notes }
  }
  const zA = inverseNormalCdf(1 - alpha)
  const zB = inverseNormalCdf(1 - (1 - power) / 2)
  const n =
    (2 * input.sigma ** 2 * (zA + zB) ** 2) / input.epsilon ** 2
  return { status: 'ok', nPerArm: n, notes }
}

export function numericalEquivalenceSampleSize(input: {
  effect: number
  varianceA: number
  varianceB: number
  epsilon: number
  alpha?: number
  power?: number
}): { status: 'ok' | 'unavailable'; nPerArm: number | null } {
  const alpha = input.alpha ?? 0.05
  const target = input.power ?? 0.8
  let lo = 2
  let hi = 2
  for (let i = 0; i < 50; i++) {
    const p = equivalencePower({
      effect: input.effect,
      varianceA: input.varianceA,
      varianceB: input.varianceB,
      nA: hi,
      nB: hi,
      epsilon: input.epsilon,
      alpha,
    }).power
    if (p != null && p >= target) break
    hi *= 2
    if (hi > 1e12) return { status: 'unavailable', nPerArm: null }
  }
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi)
    const p = equivalencePower({
      effect: input.effect,
      varianceA: input.varianceA,
      varianceB: input.varianceB,
      nA: mid,
      nB: mid,
      epsilon: input.epsilon,
      alpha,
    }).power
    if (p != null && p >= target) hi = mid
    else lo = mid
  }
  return { status: 'ok', nPerArm: hi }
}
