import { inverseNormalCdf, normalCdf } from './normal'

export interface PowerInput {
  effect: number
  varianceA: number
  varianceB: number
  nA: number
  nB: number
  alpha?: number
}

export interface PowerResult {
  status: 'ok' | 'unavailable'
  sePlan: number | null
  criticalValue: number | null
  noncentrality: number | null
  power: number | null
  alpha: number
  notes: string[]
}

export function prospectivePower(input: PowerInput): PowerResult {
  const alpha = input.alpha ?? 0.05
  const notes = [
    'Prospective power is evaluated at a candidate true effect, not at the observed effect.',
    'Do not present observed-effect power as additional evidence.',
  ]
  if (
    ![input.effect, input.varianceA, input.varianceB, input.nA, input.nB, alpha].every(
      Number.isFinite,
    ) ||
    input.nA <= 0 ||
    input.nB <= 0 ||
    input.varianceA < 0 ||
    input.varianceB < 0 ||
    alpha <= 0 ||
    alpha >= 1
  ) {
    return {
      status: 'unavailable',
      sePlan: null,
      criticalValue: null,
      noncentrality: null,
      power: null,
      alpha,
      notes: [...notes, 'Invalid power inputs.'],
    }
  }
  const sePlan = Math.sqrt(input.varianceA / input.nA + input.varianceB / input.nB)
  if (sePlan === 0) {
    return {
      status: 'unavailable',
      sePlan: 0,
      criticalValue: inverseNormalCdf(1 - alpha / 2),
      noncentrality: null,
      power: input.effect === 0 ? alpha : 1,
      alpha,
      notes: [...notes, 'Zero planning standard error.'],
    }
  }
  const c = inverseNormalCdf(1 - alpha / 2)
  const lambda = input.effect / sePlan
  const power = 1 - normalCdf(c - lambda) + normalCdf(-c - lambda)
  return {
    status: 'ok',
    sePlan,
    criticalValue: c,
    noncentrality: lambda,
    power,
    alpha,
    notes,
  }
}

export function powerCurveByEffect(input: {
  varianceA: number
  varianceB: number
  nA: number
  nB: number
  alpha?: number
  effects: number[]
}): Array<{ effect: number; power: number | null }> {
  return input.effects.map((effect) => ({
    effect,
    power: prospectivePower({ ...input, effect }).power,
  }))
}

export function powerCurveBySampleSize(input: {
  effect: number
  varianceA: number
  varianceB: number
  alpha?: number
  sampleSizes: number[]
}): Array<{ nPerArm: number; power: number | null }> {
  return input.sampleSizes.map((n) => ({
    nPerArm: n,
    power: prospectivePower({
      effect: input.effect,
      varianceA: input.varianceA,
      varianceB: input.varianceB,
      nA: n,
      nB: n,
      alpha: input.alpha,
    }).power,
  }))
}
