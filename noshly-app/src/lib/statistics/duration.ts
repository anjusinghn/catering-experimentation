import { MATURITY_LAG_DAYS } from '../maturity'

export type DurationStatus = 'ok' | 'unavailable' | 'infinite'

export interface DurationPlan {
  status: DurationStatus
  includedAPerDay: number | null
  includedBPerDay: number | null
  recruitmentDays: number | null
  maturationDays: number
  totalDays: number | null
  candidatesRequired: number | null
  outcomeWindowDays: number
  maturityLagDays: number
  notes: string[]
}

export function experimentDurationPlan(input: {
  dailyNewCandidates: number
  trafficFraction: number
  pA: number
  pB: number
  inclusionRate: number
  requiredMatureA: number
  requiredMatureB: number
  outcomeWindowDays?: number
  maturityLagDays?: number
}): DurationPlan {
  const outcomeWindowDays = input.outcomeWindowDays ?? 14
  const maturityLagDays = input.maturityLagDays ?? MATURITY_LAG_DAYS
  const notes = [
    'Planning estimates under assumed traffic, rollout, and inclusion — not guaranteed completion dates.',
    `Uses documented maturity policy: window ${outcomeWindowDays} days + lag ${maturityLagDays} days.`,
  ]

  const ratesZero =
    input.dailyNewCandidates <= 0 ||
    input.trafficFraction <= 0 ||
    input.inclusionRate <= 0 ||
    input.pA <= 0 ||
    input.pB <= 0

  if (
    ![
      input.dailyNewCandidates,
      input.trafficFraction,
      input.pA,
      input.pB,
      input.inclusionRate,
      input.requiredMatureA,
      input.requiredMatureB,
    ].every(Number.isFinite)
  ) {
    return {
      status: 'unavailable',
      includedAPerDay: null,
      includedBPerDay: null,
      recruitmentDays: null,
      maturationDays: outcomeWindowDays + maturityLagDays,
      totalDays: null,
      candidatesRequired: null,
      outcomeWindowDays,
      maturityLagDays,
      notes: [...notes, 'Nonfinite planner inputs.'],
    }
  }

  if (ratesZero) {
    return {
      status: 'infinite',
      includedAPerDay:
        input.dailyNewCandidates *
        input.trafficFraction *
        input.inclusionRate *
        input.pA,
      includedBPerDay:
        input.dailyNewCandidates *
        input.trafficFraction *
        input.inclusionRate *
        input.pB,
      recruitmentDays: Number.POSITIVE_INFINITY,
      maturationDays: outcomeWindowDays + maturityLagDays,
      totalDays: Number.POSITIVE_INFINITY,
      candidatesRequired: Number.POSITIVE_INFINITY,
      outcomeWindowDays,
      maturityLagDays,
      notes: [
        ...notes,
        'Zero traffic, rollout, inclusion, or arm allocation → infinite/unavailable duration.',
      ],
    }
  }

  const includedAPerDay =
    input.dailyNewCandidates *
    input.trafficFraction *
    input.inclusionRate *
    input.pA
  const includedBPerDay =
    input.dailyNewCandidates *
    input.trafficFraction *
    input.inclusionRate *
    input.pB
  const recruitmentDays = Math.max(
    input.requiredMatureA / includedAPerDay,
    input.requiredMatureB / includedBPerDay,
  )
  const maturationDays = outcomeWindowDays + maturityLagDays
  const totalDays = recruitmentDays + maturationDays
  const candidatesRequired =
    recruitmentDays * input.dailyNewCandidates

  return {
    status: 'ok',
    includedAPerDay,
    includedBPerDay,
    recruitmentDays,
    maturationDays,
    totalDays,
    candidatesRequired,
    outcomeWindowDays,
    maturityLagDays,
    notes,
  }
}
