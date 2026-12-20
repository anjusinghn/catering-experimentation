import { experimentDurationPlan } from '../statistics/duration'
import {
  equalAllocationEquivalenceSampleSize,
  equivalencePower,
} from '../statistics/equivalence-power'
import { prospectivePower, powerCurveByEffect, powerCurveBySampleSize } from '../statistics/power'
import {
  equalAllocationSampleSize,
  minimumDetectableEffect,
} from '../statistics/sample-size'

export interface PlannerInputs {
  baselineUsd: number
  sdUsd: number
  effectUsd: number
  liftPct: number | null
  alpha: number
  power: number
  trafficFraction: number
  pA: number
  pB: number
  inclusionRate: number
  dailyNewCandidates: number
  epsilon: number
  outcomeWindowDays: number
  maturityLagDays: number
}

export const PLANNER_DEFAULTS: PlannerInputs = {
  baselineUsd: 10,
  sdUsd: 30,
  effectUsd: 0.3,
  liftPct: 3,
  alpha: 0.05,
  power: 0.8,
  trafficFraction: 0.2,
  pA: 0.5,
  pB: 0.5,
  inclusionRate: 0.3,
  dailyNewCandidates: 10_000,
  epsilon: 0.1,
  outcomeWindowDays: 14,
  maturityLagDays: 2,
}

export interface PlannerValidation {
  ok: boolean
  errors: string[]
}

export function validatePlannerInputs(input: PlannerInputs): PlannerValidation {
  const errors: string[] = []
  if (!(input.sdUsd > 0)) errors.push('Standard deviation must be positive.')
  if (!(input.effectUsd !== 0)) errors.push('Candidate effect must be non-zero.')
  if (!(input.alpha > 0 && input.alpha < 1)) errors.push('Alpha must be in (0,1).')
  if (!(input.power > 0 && input.power < 1)) errors.push('Power must be in (0,1).')
  if (!(input.trafficFraction >= 0 && input.trafficFraction <= 1)) {
    errors.push('Rollout fraction must be in [0,1].')
  }
  if (!(input.pA > 0 && input.pB > 0) || Math.abs(input.pA + input.pB - 1) > 1e-9) {
    errors.push('A/B allocation must be positive and sum to 1.')
  }
  if (!(input.inclusionRate >= 0 && input.inclusionRate <= 1)) {
    errors.push('Inclusion rate must be in [0,1].')
  }
  if (!(input.epsilon > 0)) errors.push('Equivalence margin must be positive.')
  if (!(input.outcomeWindowDays > 0)) errors.push('Observation window must be positive.')
  if (!(input.maturityLagDays >= 0)) errors.push('Maturity lag cannot be negative.')
  if (!Number.isFinite(input.dailyNewCandidates)) {
    errors.push('Daily candidates must be finite.')
  }
  if (!(input.baselineUsd > 0)) {
    errors.push('Baseline mean must be positive so percentage lift is defined.')
  }
  return { ok: errors.length === 0, errors }
}

export function runPlanner(input: PlannerInputs) {
  const validation = validatePlannerInputs(input)
  if (!validation.ok) {
    return { validation, result: null }
  }
  const n = equalAllocationSampleSize({
    sigma: input.sdUsd,
    effect: input.effectUsd,
    alpha: input.alpha,
    power: input.power,
  })
  const nPerArm = n.nPerArm == null ? null : Math.ceil(n.nPerArm)
  const eqRaw = equalAllocationEquivalenceSampleSize({
    sigma: input.sdUsd,
    epsilon: input.epsilon,
    alpha: input.alpha,
    power: input.power,
  })
  const eq = {
    ...eqRaw,
    nPerArm: eqRaw.nPerArm == null ? null : Math.ceil(eqRaw.nPerArm),
  }
  const duration =
    nPerArm == null
      ? null
      : experimentDurationPlan({
          dailyNewCandidates: input.dailyNewCandidates,
          trafficFraction: input.trafficFraction,
          pA: input.pA,
          pB: input.pB,
          inclusionRate: input.inclusionRate,
          requiredMatureA: nPerArm,
          requiredMatureB: nPerArm,
          outcomeWindowDays: input.outcomeWindowDays,
          maturityLagDays: input.maturityLagDays,
        })
  const mde =
    nPerArm == null
      ? null
      : minimumDetectableEffect({
          sigma: input.sdUsd,
          nPerArm,
          alpha: input.alpha,
          power: input.power,
        })
  const powerAtN =
    nPerArm == null
      ? null
      : prospectivePower({
          effect: input.effectUsd,
          varianceA: input.sdUsd ** 2,
          varianceB: input.sdUsd ** 2,
          nA: nPerArm,
          nB: nPerArm,
          alpha: input.alpha,
        })
  const eqPower =
    nPerArm == null
      ? null
      : equivalencePower({
          effect: 0,
          varianceA: input.sdUsd ** 2,
          varianceB: input.sdUsd ** 2,
          nA: nPerArm,
          nB: nPerArm,
          epsilon: input.epsilon,
          alpha: input.alpha,
        })

  return {
    validation,
    result: {
      sampleSize: { ...n, nPerArm },
      equivalenceSampleSize: eq,
      duration,
      mde,
      powerAtN,
      eqPower,
      powerByEffect: powerCurveByEffect({
        varianceA: input.sdUsd ** 2,
        varianceB: input.sdUsd ** 2,
        nA: nPerArm ?? 157_000,
        nB: nPerArm ?? 157_000,
        alpha: input.alpha,
        effects: [-0.4, -0.2, 0, 0.1, 0.2, 0.3, 0.4, 0.5],
      }),
      powerBySampleSize: powerCurveBySampleSize({
        effect: input.effectUsd,
        varianceA: input.sdUsd ** 2,
        varianceB: input.sdUsd ** 2,
        alpha: input.alpha,
        sampleSizes: [10_000, 25_000, 50_000, 100_000, 157_000, 200_000, 300_000],
      }),
      nVsMde: [0.5, 0.4, 0.3, 0.2, 0.15, 0.1].map((effect) => ({
        effect,
        nPerArm: equalAllocationSampleSize({
          sigma: input.sdUsd,
          effect,
          alpha: input.alpha,
          power: input.power,
        }).nPerArm,
      })),
    },
  }
}
