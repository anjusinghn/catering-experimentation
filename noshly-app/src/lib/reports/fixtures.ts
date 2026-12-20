import {
  analyzeDifferenceFromSummariesNormal,
  analyzeDifferenceFromSummariesWelchT,
} from '../statistics/inference'
import { tostFromDifference } from '../statistics/tost'
import { noninferiorityFromDifference } from '../statistics/noninferiority'
import { MATURITY_LAG_DAYS, MATURITY_POLICY_VERSION } from '../maturity'

export type FixtureScenario =
  | 'positive'
  | 'harmful'
  | 'equivalent'
  | 'inconclusive'
  | 'broken_inclusion'
  | 'missing_acks'

export interface FixtureReportSeed {
  scenario: FixtureScenario
  label: string
  provenance: 'reference_statistical_fixture'
  note: string
  nA: number
  nB: number
  meanA: number
  meanB: number
  sdA: number
  sdB: number
  bucketed: { A: number; B: number; OUT: number }
  included: { A: number; B: number }
  renderAcks: { A: number; B: number }
}

export const FIXTURE_SCENARIOS: Record<FixtureScenario, FixtureReportSeed> = {
  positive: {
    scenario: 'positive',
    label: 'Reference fixture — detectable positive effect',
    provenance: 'reference_statistical_fixture',
    note: 'Summary-statistic fixture from the math spec. Not loaded from D1 visitor rows.',
    nA: 200_000,
    nB: 200_000,
    meanA: 10,
    meanB: 10.3,
    sdA: 30,
    sdB: 30,
    bucketed: { A: 400_000, B: 400_000, OUT: 3_200_000 },
    included: { A: 200_000, B: 200_000 },
    renderAcks: { A: 190_000, B: 188_000 },
  },
  harmful: {
    scenario: 'harmful',
    label: 'Reference fixture — harmful treatment effect',
    provenance: 'reference_statistical_fixture',
    note: 'Synthetic summary statistics for teaching a negative effect. Not D1 records.',
    nA: 200_000,
    nB: 200_000,
    meanA: 10.3,
    meanB: 10,
    sdA: 30,
    sdB: 30,
    bucketed: { A: 400_000, B: 400_000, OUT: 3_200_000 },
    included: { A: 200_000, B: 200_000 },
    renderAcks: { A: 190_000, B: 188_000 },
  },
  equivalent: {
    scenario: 'equivalent',
    label: 'Reference fixture — precise practical equivalence',
    provenance: 'reference_statistical_fixture',
    note: 'Math-spec precise-zero fixture. Not D1 visitor rows.',
    nA: 2_000_000,
    nB: 2_000_000,
    meanA: 10,
    meanB: 10,
    sdA: 30,
    sdB: 30,
    bucketed: { A: 4_000_000, B: 4_000_000, OUT: 32_000_000 },
    included: { A: 2_000_000, B: 2_000_000 },
    renderAcks: { A: 1_900_000, B: 1_880_000 },
  },
  inconclusive: {
    scenario: 'inconclusive',
    label: 'Reference fixture — uncertain / inconclusive',
    provenance: 'reference_statistical_fixture',
    note: 'Math-spec uncertain-zero fixture at n=200,000. Not D1 visitor rows.',
    nA: 200_000,
    nB: 200_000,
    meanA: 10,
    meanB: 10,
    sdA: 30,
    sdB: 30,
    bucketed: { A: 400_000, B: 400_000, OUT: 3_200_000 },
    included: { A: 200_000, B: 200_000 },
    renderAcks: { A: 190_000, B: 188_000 },
  },
  broken_inclusion: {
    scenario: 'broken_inclusion',
    label: 'Reference fixture — treatment-dependent inclusion',
    provenance: 'reference_statistical_fixture',
    note: 'Illustrates inclusion SRM. Summary counts only; not a causal result.',
    nA: 90_000,
    nB: 180_000,
    meanA: 10,
    meanB: 10.4,
    sdA: 30,
    sdB: 30,
    bucketed: { A: 300_000, B: 300_000, OUT: 2_400_000 },
    included: { A: 90_000, B: 180_000 },
    renderAcks: { A: 85_000, B: 170_000 },
  },
  missing_acks: {
    scenario: 'missing_acks',
    label: 'Reference fixture — missing B render acknowledgments',
    provenance: 'reference_statistical_fixture',
    note: 'Primary N is unchanged by missing acks. Diagnostic rates differ.',
    nA: 200_000,
    nB: 200_000,
    meanA: 10,
    meanB: 10.3,
    sdA: 30,
    sdB: 30,
    bucketed: { A: 400_000, B: 400_000, OUT: 3_200_000 },
    included: { A: 200_000, B: 200_000 },
    renderAcks: { A: 190_000, B: 40_000 },
  },
}

export function buildFixtureAnalysis(scenario: FixtureScenario) {
  const seed = FIXTURE_SCENARIOS[scenario]
  const a = { n: seed.nA, mean: seed.meanA, variance: seed.sdA ** 2 }
  const b = { n: seed.nB, mean: seed.meanB, variance: seed.sdB ** 2 }
  const normal = analyzeDifferenceFromSummariesNormal(a, b)
  const welch = analyzeDifferenceFromSummariesWelchT(a, b)
  return {
    seed,
    normal,
    welch,
    tost: tostFromDifference(normal, 0.1),
    noninferiority: noninferiorityFromDifference(normal, 0.1, {
      demonstrationConvention: true,
    }),
    maturityPolicyVersion: MATURITY_POLICY_VERSION,
    maturityLagDays: MATURITY_LAG_DAYS,
  }
}
