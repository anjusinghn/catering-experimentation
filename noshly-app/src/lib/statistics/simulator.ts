import { mulberry32, lognormal } from './prng'

export type SimDecision = 'A' | 'B' | 'OUT'

export interface SimVisitor {
  visitorId: string
  decision: SimDecision
  eligible: boolean
  delayedEligible: boolean
  included: boolean
  includedAtDay: number | null
  renderAck: boolean
  purchased: boolean
  ordersUsd: number[]
  bookingsUsd: number
  cancelledUsd: number
  includedAtMs: number | null
  observationDeadlineMs: number | null
}

export interface SimulatorConfig {
  seed: number
  nCandidates: number
  trafficFraction: number
  pA: number
  inclusionRate: number
  delayedInclusionRate: number
  purchaseProbA: number
  purchaseProbB: number
  lognormalMu: number
  lognormalSigma: number
  renderAckRateA: number
  renderAckRateB: number
  cancelRate: number
  /** If true, B inclusion only when a treatment toggle click occurs. */
  biasedToggleInclusion: boolean
  toggleClickRateB: number
}

export const DEFAULT_SIM: SimulatorConfig = {
  seed: 20261218,
  nCandidates: 4000,
  trafficFraction: 0.2,
  pA: 0.5,
  inclusionRate: 0.3,
  delayedInclusionRate: 0.05,
  purchaseProbA: 0.1,
  purchaseProbB: 0.1,
  lognormalMu: Math.log(25),
  lognormalSigma: 0.6,
  renderAckRateA: 0.95,
  renderAckRateB: 0.95,
  cancelRate: 0.02,
  biasedToggleInclusion: false,
  toggleClickRateB: 0.4,
}

export type ScenarioName =
  | 'aa'
  | 'detectable_positive'
  | 'harmful'
  | 'precise_flat'
  | 'inconclusive'
  | 'small_positive_equivalent'
  | 'biased_inclusion'
  | 'missing_b_acks'
  | 'duplicate_attempts'
  | 'skewed_spend'
  | 'srm_mismatch'
  | 'premature_stopping'

export function scenarioConfig(name: ScenarioName, seed = 1): SimulatorConfig {
  const base = { ...DEFAULT_SIM, seed }
  switch (name) {
    case 'aa':
      return { ...base, purchaseProbA: 0.12, purchaseProbB: 0.12 }
    case 'detectable_positive':
      return { ...base, purchaseProbA: 0.1, purchaseProbB: 0.16, nCandidates: 8000 }
    case 'harmful':
      return { ...base, purchaseProbA: 0.16, purchaseProbB: 0.1, nCandidates: 8000 }
    case 'precise_flat':
      return {
        ...base,
        nCandidates: 20_000,
        purchaseProbA: 0.12,
        purchaseProbB: 0.12,
      }
    case 'inconclusive':
      return { ...base, nCandidates: 800, purchaseProbA: 0.12, purchaseProbB: 0.13 }
    case 'small_positive_equivalent':
      return {
        ...base,
        nCandidates: 12_000,
        purchaseProbA: 0.12,
        purchaseProbB: 0.125,
      }
    case 'biased_inclusion':
      return { ...base, biasedToggleInclusion: true, toggleClickRateB: 0.45 }
    case 'missing_b_acks':
      return { ...base, renderAckRateB: 0.2 }
    case 'duplicate_attempts':
      return { ...base }
    case 'skewed_spend':
      return { ...base, lognormalSigma: 1.4, purchaseProbA: 0.05, purchaseProbB: 0.05 }
    case 'srm_mismatch':
      // Deliberately skew selected traffic toward A after rollout.
      return { ...base, pA: 0.8 }
    case 'premature_stopping':
      return { ...base, nCandidates: 2000, purchaseProbA: 0.12, purchaseProbB: 0.12 }
  }
}

function assign(rng: () => number, rho: number, pA: number): SimDecision {
  if (rng() >= rho) return 'OUT'
  return rng() < pA ? 'A' : 'B'
}

export function generateSyntheticTraffic(
  config: SimulatorConfig,
): SimVisitor[] {
  const rng = mulberry32(config.seed)
  const visitors: SimVisitor[] = []
  for (let i = 0; i < config.nCandidates; i++) {
    const decision = assign(rng, config.trafficFraction, config.pA)
    const eligibleNow = rng() < config.inclusionRate
    const delayedEligible =
      !eligibleNow && rng() < config.delayedInclusionRate
    let included = false
    let includedAtDay: number | null = null
    if (decision === 'A' || decision === 'B') {
      if (config.biasedToggleInclusion && decision === 'B') {
        const clicked = rng() < config.toggleClickRateB
        included = eligibleNow && clicked
      } else {
        included = eligibleNow || delayedEligible
      }
      if (included) includedAtDay = delayedEligible && !eligibleNow ? 3 : 0
    }
    const purchaseP =
      decision === 'B' ? config.purchaseProbB : config.purchaseProbA
    const purchased = included && rng() < purchaseP
    const ordersUsd: number[] = []
    let cancelledUsd = 0
    if (purchased) {
      const nOrders = rng() < 0.2 ? 2 : 1
      for (let o = 0; o < nOrders; o++) {
        const amount = lognormal(rng, config.lognormalMu, config.lognormalSigma)
        ordersUsd.push(amount)
        if (rng() < config.cancelRate) {
          const cancel = amount * (rng() < 0.5 ? 1 : 0.5)
          cancelledUsd += cancel
        }
      }
    }
    const gross = ordersUsd.reduce((s, x) => s + x, 0)
    const bookingsUsd = Math.max(0, gross - cancelledUsd)
    const ackRate =
      decision === 'B' ? config.renderAckRateB : config.renderAckRateA
    const originMs = 1_700_000_000_000 + config.seed * 1000
    const includedAtMs =
      included && includedAtDay != null
        ? originMs + includedAtDay * 24 * 60 * 60 * 1000
        : null
    visitors.push({
      visitorId: `sim_${config.seed}_${i}`,
      decision,
      eligible: eligibleNow,
      delayedEligible,
      included,
      includedAtDay,
      renderAck: included && rng() < ackRate,
      purchased,
      ordersUsd,
      bookingsUsd: included ? bookingsUsd : 0,
      cancelledUsd,
      includedAtMs,
      observationDeadlineMs:
        includedAtMs == null ? null : includedAtMs + 14 * 24 * 60 * 60 * 1000,
    })
  }
  return visitors
}

export function matureIncludedOutcomes(visitors: readonly SimVisitor[]): {
  A: number[]
  B: number[]
} {
  const A: number[] = []
  const B: number[] = []
  for (const v of visitors) {
    if (!v.included) continue
    if (v.decision === 'A') A.push(v.bookingsUsd)
    if (v.decision === 'B') B.push(v.bookingsUsd)
  }
  return { A, B }
}

export function simulateDuplicates(config: SimulatorConfig): {
  uniqueOrders: number
  attemptedOrders: number
  uniqueEvents: number
  attemptedEvents: number
} {
  const visitors = generateSyntheticTraffic(config)
  let uniqueOrders = 0
  let attemptedOrders = 0
  let uniqueEvents = 0
  let attemptedEvents = 0
  for (const v of visitors) {
    if (!v.included) continue
    uniqueEvents += 1
    attemptedEvents += 2
    if (v.purchased) {
      uniqueOrders += v.ordersUsd.length
      attemptedOrders += v.ordersUsd.length * 2
    }
  }
  return { uniqueOrders, attemptedOrders, uniqueEvents, attemptedEvents }
}
