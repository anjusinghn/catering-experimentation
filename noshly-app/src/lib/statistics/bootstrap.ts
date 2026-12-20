import { mulberry32 } from './prng'
import { describeSample } from './descriptive'
import { relativeLift } from './descriptive'

export interface BootstrapResult {
  status: 'ok' | 'unavailable'
  seed: number
  replicates: number
  effectPoint: number | null
  effectCiLower: number | null
  effectCiUpper: number | null
  liftPoint: number | null
  liftCiLower: number | null
  liftCiUpper: number | null
  liftStatus: 'ok' | 'undefined_control_mean' | 'unavailable'
  notes: string[]
}

function resampleMean(values: readonly number[], rng: () => number): number {
  const n = values.length
  let sum = 0
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rng() * n)
    sum += values[idx]!
  }
  return sum / n
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  if (lo === hi) return sorted[lo]!
  const w = idx - lo
  return sorted[lo]! * (1 - w) + sorted[hi]! * w
}

/**
 * Visitor-level percentile bootstrap.
 * Resamples whole visitor outcomes within each arm, including zeros.
 * High-value orders are never silently trimmed.
 */
export function visitorBootstrap(input: {
  outcomesA: readonly number[]
  outcomesB: readonly number[]
  replicates?: number
  seed?: number
  alpha?: number
}): BootstrapResult {
  const replicates = input.replicates ?? 2000
  const seed = input.seed ?? 1
  const alpha = input.alpha ?? 0.05
  const notes = [
    'Resamples whole visitors, not individual orders.',
    'Zero-spend visitors remain in the resampled arms.',
    'Relative-lift intervals use the bootstrap distribution of the ratio of means, not dollar endpoints divided by the estimated control mean.',
    'Skewed spending and large catering orders can make bootstrap intervals differ from normal-approximation intervals.',
  ]

  if (input.outcomesA.length < 2 || input.outcomesB.length < 2) {
    return {
      status: 'unavailable',
      seed,
      replicates,
      effectPoint: null,
      effectCiLower: null,
      effectCiUpper: null,
      liftPoint: null,
      liftCiLower: null,
      liftCiUpper: null,
      liftStatus: 'unavailable',
      notes: [...notes, 'Need at least two visitors per arm.'],
    }
  }

  const meanA = describeSample(input.outcomesA).mean!
  const meanB = describeSample(input.outcomesB).mean!
  const effectPoint = meanB - meanA
  const lift = relativeLift(meanA, meanB)

  const rng = mulberry32(seed)
  const effects: number[] = []
  const lifts: number[] = []
  let undefinedLiftDraws = 0
  for (let r = 0; r < replicates; r++) {
    const a = resampleMean(input.outcomesA, rng)
    const b = resampleMean(input.outcomesB, rng)
    effects.push(b - a)
    if (a === 0) undefinedLiftDraws += 1
    else lifts.push((b - a) / a)
  }
  effects.sort((x, y) => x - y)

  let liftCiLower: number | null = null
  let liftCiUpper: number | null = null
  let liftStatus: BootstrapResult['liftStatus'] = lift.status === 'ok' ? 'ok' : 'undefined_control_mean'
  if (lift.status !== 'ok' || undefinedLiftDraws > 0 || lifts.length < replicates) {
    liftStatus = 'undefined_control_mean'
    notes.push(
      'Relative lift interval unavailable because the control mean is zero in the sample or in at least one bootstrap draw.',
    )
  } else {
    lifts.sort((x, y) => x - y)
    liftCiLower = percentile(lifts, alpha / 2)
    liftCiUpper = percentile(lifts, 1 - alpha / 2)
  }

  return {
    status: 'ok',
    seed,
    replicates,
    effectPoint,
    effectCiLower: percentile(effects, alpha / 2),
    effectCiUpper: percentile(effects, 1 - alpha / 2),
    liftPoint: lift.lift,
    liftCiLower,
    liftCiUpper,
    liftStatus,
    notes,
  }
}
