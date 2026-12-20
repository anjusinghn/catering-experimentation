/**
 * Compare analytical vs bootstrap intervals on a skewed local sample.
 * npx tsx scripts/bootstrap-compare.mts --seed 7
 */
import { analyzeDifferenceNormal } from '../src/lib/statistics/inference.ts'
import { visitorBootstrap } from '../src/lib/statistics/bootstrap.ts'
import {
  generateSyntheticTraffic,
  matureIncludedOutcomes,
  scenarioConfig,
} from '../src/lib/statistics/simulator.ts'

const seed = Number(
  process.argv.includes('--seed')
    ? process.argv[process.argv.indexOf('--seed') + 1]
    : '7',
)
const visitors = generateSyntheticTraffic(scenarioConfig('skewed_spend', seed))
const { A, B } = matureIncludedOutcomes(visitors)
const analytical = analyzeDifferenceNormal(A, B)
const boot = visitorBootstrap({
  outcomesA: A,
  outcomesB: B,
  seed,
  replicates: 1500,
})
console.log(
  JSON.stringify(
    {
      nA: A.length,
      nB: B.length,
      analytical: {
        effect: analytical.effect,
        ci95: [analytical.ciLower, analytical.ciUpper],
      },
      bootstrap: boot,
    },
    null,
    2,
  ),
)
