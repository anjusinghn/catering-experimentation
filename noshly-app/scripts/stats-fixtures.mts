/**
 * Print math-spec numerical fixture results.
 * Usage: npx tsx scripts/stats-fixtures.mts
 */
import {
  analyzeDifferenceFromSummariesNormal,
  tostFromDifference,
} from '../src/lib/statistics/index.ts'
import { equalAllocationSampleSize } from '../src/lib/statistics/sample-size.ts'
import { prospectivePower } from '../src/lib/statistics/power.ts'
import { equalAllocationEquivalenceSampleSize } from '../src/lib/statistics/equivalence-power.ts'
import {
  FIXTURE_DETECTABLE,
  FIXTURE_PRECISE_ZERO,
  FIXTURE_UNCERTAIN_ZERO,
} from '../src/lib/statistics/fixtures.ts'

function arm(f: { nA: number; meanA: number; sdA: number; nB: number; meanB: number; sdB: number }) {
  return analyzeDifferenceFromSummariesNormal(
    { n: f.nA, mean: f.meanA, variance: f.sdA ** 2 },
    { n: f.nB, mean: f.meanB, variance: f.sdB ** 2 },
  )
}

const d = arm(FIXTURE_DETECTABLE)
const u = arm(FIXTURE_UNCERTAIN_ZERO)
const p = arm(FIXTURE_PRECISE_ZERO)
const n = equalAllocationSampleSize({ sigma: 30, effect: 0.3 })
const power = prospectivePower({
  effect: 0.3,
  varianceA: 900,
  varianceB: 900,
  nA: 200_000,
  nB: 200_000,
})
const eq = equalAllocationEquivalenceSampleSize({ sigma: 30, epsilon: 0.1 })

console.log(
  JSON.stringify(
    {
      detectable: {
        effect: d.effect,
        liftPct: d.relativeLiftPct,
        se: d.se,
        p: d.pTwoSided,
        ci95: [d.ciLower, d.ciUpper],
      },
      uncertainZero: tostFromDifference(u, 0.1),
      preciseZero: tostFromDifference(p, 0.1),
      superiorityN: n.nPerArm,
      powerAt200k: power.power,
      equivalenceN: eq.nPerArm,
    },
    null,
    2,
  ),
)
