/**
 * Local seeded simulations. Never writes to remote D1.
 *
 * npx tsx scripts/simulate.mts --scenario aa --iterations 80 --seed 1
 * npx tsx scripts/simulate.mts --scenario detectable_positive --iterations 80 --seed 1
 * npx tsx scripts/simulate.mts --peeking --iterations 80 --seed 1
 */
import { runMonteCarlo, runPeekingDemo } from '../src/lib/statistics/monte-carlo.ts'
import type { ScenarioName } from '../src/lib/statistics/simulator.ts'

function arg(name: string) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const iterations = Number(arg('--iterations') ?? '80')
const seed = Number(arg('--seed') ?? '1')
if (process.argv.includes('--peeking')) {
  console.log(
    JSON.stringify(
      runPeekingDemo({
        iterations,
        seed,
        looks: 5,
        nCandidatesFinal: 2000,
      }),
      null,
      2,
    ),
  )
} else {
  const scenario = (arg('--scenario') ?? 'aa') as ScenarioName
  console.log(
    JSON.stringify(
      runMonteCarlo({
        scenario,
        iterations,
        seed,
        nCandidates: Number(arg('--candidates') ?? '2500'),
      }),
      null,
      2,
    ),
  )
}
