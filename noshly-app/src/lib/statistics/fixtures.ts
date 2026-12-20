/** Math-spec §5 fixture inputs. Expected outputs are computed, never hardcoded in the engine. */

export const FIXTURE_DETECTABLE = {
  nA: 200_000,
  nB: 200_000,
  meanA: 10,
  meanB: 10.3,
  sdA: 30,
  sdB: 30,
}

export const FIXTURE_UNCERTAIN_ZERO = {
  nA: 200_000,
  nB: 200_000,
  meanA: 10,
  meanB: 10,
  sdA: 30,
  sdB: 30,
}

export const FIXTURE_PRECISE_ZERO = {
  nA: 2_000_000,
  nB: 2_000_000,
  meanA: 10,
  meanB: 10,
  sdA: 30,
  sdB: 30,
}

export const FIXTURE_SUPERIORITY_PLAN = {
  sigma: 30,
  effect: 0.3,
  alpha: 0.05,
  power: 0.8,
  nForPower: 200_000,
}

export const FIXTURE_EQUIVALENCE_PLAN = {
  sigma: 30,
  epsilon: 0.1,
  effect: 0,
  alpha: 0.05,
  power: 0.8,
}

/** Trusted published targets from the math spec, used only in tests. */
export const FIXTURE_EXPECTED = {
  detectable: {
    effect: 0.3,
    liftPct: 3,
    se: 0.09486833,
    p: 0.0015654,
    ci95: [0.11406149, 0.48593851] as const,
  },
  uncertainZero: {
    ci90: [-0.15604452, 0.15604452] as const,
    equivalent: false,
  },
  preciseZero: {
    ci90: [-0.04934561, 0.04934561] as const,
    equivalent: true,
  },
  superiorityN: 156_978,
  powerAt200k: 0.8854,
  equivalenceN: 1_541_493,
}

export const FIXTURE_TOLERANCE = {
  se: 5e-8,
  p: 5e-7,
  ci: 5e-7,
  n: 1,
  power: 5e-4,
}
