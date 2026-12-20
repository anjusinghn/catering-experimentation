import { analyzeDifferenceNormal } from './inference'
import { tostFromDifference } from './tost'
import {
  generateSyntheticTraffic,
  matureIncludedOutcomes,
  scenarioConfig,
  type ScenarioName,
  type SimulatorConfig,
} from './simulator'

export interface MonteCarloSummary {
  scenario: ScenarioName | 'peeking'
  seed: number
  iterations: number
  nCandidates: number
  falsePositiveRate: number | null
  detectionRate: number | null
  coverageRate: number | null
  equivalenceRate: number | null
  meanP: number | null
  notes: string[]
}

function mcSe(p: number, n: number): number {
  return Math.sqrt((p * (1 - p)) / n)
}

export function runMonteCarlo(input: {
  scenario: ScenarioName
  iterations: number
  seed: number
  nCandidates?: number
  epsilon?: number
}): MonteCarloSummary {
  const epsilon = input.epsilon ?? 0.1
  let rejects = 0
  let covered = 0
  let equivalent = 0
  let pSum = 0
  let pCount = 0
  const notes = [
    'One significant A/A result is expected occasionally at alpha=0.05.',
    'Monte Carlo rates have sampling error; they need not match theoretical power exactly.',
  ]

  for (let i = 0; i < input.iterations; i++) {
    const cfg: SimulatorConfig = {
      ...scenarioConfig(input.scenario, input.seed + i),
      ...(input.nCandidates ? { nCandidates: input.nCandidates } : {}),
    }
    const visitors = generateSyntheticTraffic(cfg)
    const { A, B } = matureIncludedOutcomes(visitors)
    const diff = analyzeDifferenceNormal(A, B, 0.05)
    const tost = tostFromDifference(diff, epsilon)
    if (diff.status === 'ok' && diff.pTwoSided != null) {
      pSum += diff.pTwoSided
      pCount += 1
      if (diff.pTwoSided < 0.05) rejects += 1
      const isNullScenario =
        input.scenario === 'aa' ||
        input.scenario === 'precise_flat' ||
        input.scenario === 'missing_b_acks' ||
        input.scenario === 'duplicate_attempts'
      if (
        isNullScenario &&
        diff.ciLower != null &&
        diff.ciUpper != null &&
        diff.ciLower <= 0 &&
        diff.ciUpper >= 0
      ) {
        covered += 1
      }
    }
    if (tost.equivalent === 'established') equivalent += 1
  }

  const rate = pCount === 0 ? null : rejects / pCount
  const isNull =
    input.scenario === 'aa' ||
    input.scenario === 'precise_flat' ||
    input.scenario === 'missing_b_acks'
  return {
    scenario: input.scenario,
    seed: input.seed,
    iterations: input.iterations,
    nCandidates: input.nCandidates ?? scenarioConfig(input.scenario).nCandidates,
    falsePositiveRate: isNull ? rate : null,
    detectionRate: isNull ? null : rate,
    coverageRate: isNull && pCount > 0 ? covered / pCount : null,
    equivalenceRate: equivalent / input.iterations,
    meanP: pCount > 0 ? pSum / pCount : null,
    notes: [
      ...notes,
      rate == null
        ? 'No valid p-values.'
        : `Monte Carlo SE ≈ ${mcSe(rate, pCount).toFixed(4)} over ${pCount} valid tests.`,
    ],
  }
}

/**
 * Peeking demo: look after each of `looks` growing samples and stop at p<0.05.
 * Inflates false positives relative to a single final look.
 */
export function runPeekingDemo(input: {
  iterations: number
  seed: number
  looks: number
  nCandidatesFinal: number
}): {
  iterations: number
  looks: number
  peekingRejectRate: number
  finalOnlyRejectRate: number
  notes: string[]
} {
  let peekReject = 0
  let finalReject = 0
  for (let i = 0; i < input.iterations; i++) {
    const cfg = {
      ...scenarioConfig('aa', input.seed + i),
      nCandidates: input.nCandidatesFinal,
    }
    const visitors = generateSyntheticTraffic(cfg)
    let stopped = false
    for (let look = 1; look <= input.looks; look++) {
      const n = Math.floor((input.nCandidatesFinal * look) / input.looks)
      const slice = visitors.slice(0, n)
      const { A, B } = matureIncludedOutcomes(slice)
      const diff = analyzeDifferenceNormal(A, B, 0.05)
      if (diff.status === 'ok' && diff.pTwoSided != null && diff.pTwoSided < 0.05) {
        stopped = true
        break
      }
    }
    if (stopped) peekReject += 1
    const { A, B } = matureIncludedOutcomes(visitors)
    const final = analyzeDifferenceNormal(A, B, 0.05)
    if (final.status === 'ok' && final.pTwoSided != null && final.pTwoSided < 0.05) {
      finalReject += 1
    }
  }
  return {
    iterations: input.iterations,
    looks: input.looks,
    peekingRejectRate: peekReject / input.iterations,
    finalOnlyRejectRate: finalReject / input.iterations,
    notes: [
      'Interim looks are exploratory.',
      'Repeated stopping at p<0.05 inflates false positives versus the frozen fixed-sample rule.',
      'A final decision still requires the configured sample target and mature windows.',
    ],
  }
}
