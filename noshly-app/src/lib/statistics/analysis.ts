import { conversionDiagnostics, centsToUsd } from './descriptive'
import {
  analyzeDifferenceFromSummariesNormal,
  analyzeDifferenceFromSummariesWelchT,
  analyzeDifferenceNormal,
  analyzeDifferenceWelchT,
  type DifferenceResult,
} from './inference'
import { tostFromDifference, type TostResult } from './tost'
import {
  noninferiorityFromDifference,
  type NoninferiorityResult,
} from './noninferiority'
import {
  bucketingSrm,
  inclusionSrm,
  rateOrNull,
  type SrmResult,
} from './srm'
import { prospectivePower, powerCurveByEffect, powerCurveBySampleSize } from './power'
import {
  equalAllocationSampleSize,
  V1_SAMPLE_TARGET_PER_ARM,
} from './sample-size'
import {
  equalAllocationEquivalenceSampleSize,
  equivalencePower,
} from './equivalence-power'
import { experimentDurationPlan } from './duration'
import { visitorBootstrap } from './bootstrap'
import { MATURITY_LAG_DAYS, MATURITY_POLICY_VERSION } from '../maturity'

export type AnalysisMaturityStatus = 'interim_exploratory' | 'final_eligible'

export interface VisitorOutcomeInput {
  variant: 'A' | 'B'
  bookingsCents: number
}

export interface ExperimentAnalysisResult {
  experimentId: string
  experimentVersion: number
  analysisCutoffMs: number
  populationDefinition: string
  pendingInclusions: number
  matureInclusions: number
  nA: number
  nB: number
  descriptive: {
    meanUsdA: number | null
    meanUsdB: number | null
    varianceA: number | null
    varianceB: number | null
    conversionA: ReturnType<typeof conversionDiagnostics>
    conversionB: ReturnType<typeof conversionDiagnostics>
  }
  normalApproximation: DifferenceResult
  welchTReference: DifferenceResult
  tostNormal: TostResult
  tostWelch: TostResult
  noninferiority: NoninferiorityResult
  srmBucketing: SrmResult | null
  srmInclusion: SrmResult | null
  inclusionRateA: number | null
  inclusionRateB: number | null
  renderAckRateA: number | null
  renderAckRateB: number | null
  planning: {
    configuredSampleTargetPerArm: number
    calculatedSampleSizePerArm: number | null
    equivalenceSampleSizePerArm: number | null
    powerAtTarget: number | null
    equivalencePowerAtTarget: number | null
    powerByEffect: Array<{ effect: number; power: number | null }>
    powerBySampleSize: Array<{ nPerArm: number; power: number | null }>
    duration: ReturnType<typeof experimentDurationPlan>
  }
  bootstrap: ReturnType<typeof visitorBootstrap> | null
  analysisStatus: AnalysisMaturityStatus
  assumptions: string[]
  limitations: string[]
  unavailable: string[]
}

export function analyzeExperiment(input: {
  experimentId: string
  experimentVersion: number
  analysisCutoffMs: number
  outcomes: readonly VisitorOutcomeInput[]
  pendingInclusions: number
  matureInclusions: number
  bucketed: { A: number; B: number; OUT: number }
  included: { A: number; B: number }
  renderAcks: { A: number; B: number }
  trafficFraction?: number
  pA?: number
  pB?: number
  alpha?: number
  epsilon?: number
  planningSd?: number
  targetEffect?: number
  sampleTargetPerArm?: number
  dailyNewCandidates?: number
  inclusionRateAssumption?: number
  includeBootstrap?: boolean
  bootstrapSeed?: number
}): ExperimentAnalysisResult {
  const alpha = input.alpha ?? 0.05
  const epsilon = input.epsilon ?? 0.1
  const pA = input.pA ?? 0.5
  const pB = input.pB ?? 0.5
  const rho = input.trafficFraction ?? 0.2
  const sigma = input.planningSd ?? 30
  const targetEffect = input.targetEffect ?? 0.3
  const sampleTarget = input.sampleTargetPerArm ?? V1_SAMPLE_TARGET_PER_ARM

  const usdA = input.outcomes
    .filter((r) => r.variant === 'A')
    .map((r) => centsToUsd(r.bookingsCents))
  const usdB = input.outcomes
    .filter((r) => r.variant === 'B')
    .map((r) => centsToUsd(r.bookingsCents))

  const normal = analyzeDifferenceNormal(usdA, usdB, alpha)
  const welch = analyzeDifferenceWelchT(usdA, usdB, alpha)
  const sampleA = equalAllocationSampleSize({
    sigma,
    effect: targetEffect,
    alpha,
    power: 0.8,
  })
  const eqN = equalAllocationEquivalenceSampleSize({
    sigma,
    epsilon,
    alpha,
    power: 0.8,
  })
  const powerTarget = prospectivePower({
    effect: targetEffect,
    varianceA: sigma ** 2,
    varianceB: sigma ** 2,
    nA: sampleTarget,
    nB: sampleTarget,
    alpha,
  })
  const eqPower = equivalencePower({
    effect: 0,
    varianceA: sigma ** 2,
    varianceB: sigma ** 2,
    nA: sampleTarget,
    nB: sampleTarget,
    epsilon,
    alpha,
  })

  const nA = usdA.length
  const nB = usdB.length
  const finalEligible =
    nA >= sampleTarget &&
    nB >= sampleTarget &&
    input.pendingInclusions === 0

  const unavailable: string[] = []
  if (normal.status !== 'ok') unavailable.push(`inference:${normal.status}`)

  return {
    experimentId: input.experimentId,
    experimentVersion: input.experimentVersion,
    analysisCutoffMs: input.analysisCutoffMs,
    populationDefinition:
      'Mature included A/B visitors for one experiment version; zeros included; OUT and bucket-only excluded.',
    pendingInclusions: input.pendingInclusions,
    matureInclusions: input.matureInclusions,
    nA,
    nB,
    descriptive: {
      meanUsdA: normal.meanA,
      meanUsdB: normal.meanB,
      varianceA: normal.varianceA,
      varianceB: normal.varianceB,
      conversionA: conversionDiagnostics(usdA),
      conversionB: conversionDiagnostics(usdB),
    },
    normalApproximation: normal,
    welchTReference: welch,
    tostNormal: tostFromDifference(normal, epsilon),
    tostWelch: tostFromDifference(welch, epsilon),
    noninferiority: noninferiorityFromDifference(normal, epsilon, {
      demonstrationConvention: true,
    }),
    srmBucketing: bucketingSrm(input.bucketed, rho, pA, pB),
    srmInclusion: inclusionSrm(input.included.A, input.included.B, pA, pB),
    inclusionRateA: rateOrNull(input.included.A, input.bucketed.A),
    inclusionRateB: rateOrNull(input.included.B, input.bucketed.B),
    renderAckRateA: rateOrNull(input.renderAcks.A, input.included.A),
    renderAckRateB: rateOrNull(input.renderAcks.B, input.included.B),
    planning: {
      configuredSampleTargetPerArm: sampleTarget,
      calculatedSampleSizePerArm: sampleA.nPerArm,
      equivalenceSampleSizePerArm: eqN.nPerArm,
      powerAtTarget: powerTarget.power,
      equivalencePowerAtTarget: eqPower.power,
      powerByEffect: powerCurveByEffect({
        varianceA: sigma ** 2,
        varianceB: sigma ** 2,
        nA: sampleTarget,
        nB: sampleTarget,
        alpha,
        effects: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
      }),
      powerBySampleSize: powerCurveBySampleSize({
        effect: targetEffect,
        varianceA: sigma ** 2,
        varianceB: sigma ** 2,
        alpha,
        sampleSizes: [10_000, 50_000, 100_000, 157_000, 200_000],
      }),
      duration: experimentDurationPlan({
        dailyNewCandidates: input.dailyNewCandidates ?? 10_000,
        trafficFraction: rho,
        pA,
        pB,
        inclusionRate: input.inclusionRateAssumption ?? 0.3,
        requiredMatureA: sampleTarget,
        requiredMatureB: sampleTarget,
        outcomeWindowDays: 14,
        maturityLagDays: MATURITY_LAG_DAYS,
      }),
    },
    bootstrap: input.includeBootstrap
      ? visitorBootstrap({
          outcomesA: usdA,
          outcomesB: usdB,
          seed: input.bootstrapSeed ?? 1,
          replicates: 1000,
        })
      : null,
    analysisStatus: finalEligible ? 'final_eligible' : 'interim_exploratory',
    assumptions: [
      'Independent visitor units after sticky assignment.',
      'Inclusion is pretreatment and treatment-symmetric.',
      `Maturity policy ${MATURITY_POLICY_VERSION}.`,
      'Primary inference uses the large-sample normal approximation; Welch t is a labeled reference.',
    ],
    limitations: [
      'Cookie identity is not a person-level identifier.',
      'Skewed spending can make normal CIs approximate.',
      'Noninferiority uses a demonstration margin, not a frozen primary v1 rule.',
      'Interim analyses before the sample target are exploratory.',
    ],
    unavailable,
  }
}

export {
  analyzeDifferenceFromSummariesNormal,
  analyzeDifferenceFromSummariesWelchT,
}
