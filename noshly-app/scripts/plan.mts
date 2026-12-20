/**
 * Sample-size and duration planners.
 * npx tsx scripts/plan.mts
 */
import { equalAllocationSampleSize } from '../src/lib/statistics/sample-size.ts'
import { equalAllocationEquivalenceSampleSize } from '../src/lib/statistics/equivalence-power.ts'
import { experimentDurationPlan } from '../src/lib/statistics/duration.ts'
import { prospectivePower } from '../src/lib/statistics/power.ts'

const n = equalAllocationSampleSize({ sigma: 30, effect: 0.3 })
const eq = equalAllocationEquivalenceSampleSize({ sigma: 30, epsilon: 0.1 })
const duration = experimentDurationPlan({
  dailyNewCandidates: 10_000,
  trafficFraction: 0.2,
  pA: 0.5,
  pB: 0.5,
  inclusionRate: 0.3,
  requiredMatureA: 157_000,
  requiredMatureB: 157_000,
})
const power = prospectivePower({
  effect: 0.3,
  varianceA: 900,
  varianceB: 900,
  nA: 157_000,
  nB: 157_000,
})

console.log(
  JSON.stringify(
    {
      calculatedSuperiorityN: n.nPerArm,
      frozenTargetPerArm: n.configuredTargetPerArm,
      equivalenceN: eq.nPerArm,
      powerAtFrozenTarget: power.power,
      duration,
    },
    null,
    2,
  ),
)
