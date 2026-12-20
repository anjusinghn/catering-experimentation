/**
 * One-shot local audit: actual simulated effects vs prospective power.
 * Does not claim detection rates verify planning-model 80% power.
 */
import { analyzeDifferenceNormal } from '../src/lib/statistics/inference.ts'
import { prospectivePower } from '../src/lib/statistics/power.ts'
import {
  generateSyntheticTraffic,
  matureIncludedOutcomes,
  scenarioConfig,
  type ScenarioName,
} from '../src/lib/statistics/simulator.ts'
import { describeSample } from '../src/lib/statistics/descriptive.ts'

function audit(scenario: ScenarioName, seed: number) {
  const cfg = scenarioConfig(scenario, seed)
  const visitors = generateSyntheticTraffic(cfg)
  const { A, B } = matureIncludedOutcomes(visitors)
  const da = describeSample(A)
  const db = describeSample(B)
  const diff = analyzeDifferenceNormal(A, B)
  const power =
    da.variance != null && db.variance != null && diff.effect != null
      ? prospectivePower({
          effect: diff.effect,
          varianceA: da.variance,
          varianceB: db.variance,
          nA: A.length,
          nB: B.length,
        })
      : null
  return {
    scenario,
    seed,
    nCandidates: cfg.nCandidates,
    nA: A.length,
    nB: B.length,
    meanA: da.mean,
    meanB: db.mean,
    sdA: da.stdDev,
    sdB: db.stdDev,
    effect: diff.effect,
    p: diff.pTwoSided,
    prospectivePowerAtObservedEffectAndN: power?.power ?? null,
    note: 'Prospective power here uses THIS run’s observed effect and sample sizes under the simulator generating process, not the frozen $0.30 / $30 planning model.',
  }
}

console.log(
  JSON.stringify(
    [
      audit('aa', 1),
      audit('detectable_positive', 1),
      audit('harmful', 1),
      audit('precise_flat', 1),
      audit('inconclusive', 1),
      audit('small_positive_equivalent', 1),
    ],
    null,
    2,
  ),
)
