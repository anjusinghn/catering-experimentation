import type { FixtureScenario } from './fixtures'

export const DEMO_EXPERIMENT_PREFIX = 'noshly-demo-'

export function demoExperimentId(scenario: FixtureScenario): string {
  return `${DEMO_EXPERIMENT_PREFIX}${scenario}`
}
