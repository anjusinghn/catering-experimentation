/**
 * Log-gamma, incomplete gamma, and incomplete beta.
 * Used for Student-t and chi-square CDFs. No external stats library.
 *
 * Regularized incomplete beta uses the Lentz continued fraction.
 * Regularized gamma uses series (x < a+1) or continued fraction otherwise.
 */

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843696540789e-6, 1.5056327351493116e-7,
]

export function logGamma(z: number): number {
  if (z < 0.5) {
    return (
      Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z)
    )
  }
  z -= 1
  let x = LANCZOS[0]!
  for (let i = 1; i < LANCZOS.length; i++) x += LANCZOS[i]! / (z + i)
  const t = z + 7.5
  return (
    0.5 * Math.log(2 * Math.PI) +
    (z + 0.5) * Math.log(t) -
    t +
    Math.log(x)
  )
}

export function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b)
}

const MAX_ITER = 200
const EPS = 3e-14

function gammaSeries(a: number, x: number): number {
  let ap = a
  let sum = 1 / a
  let del = sum
  for (let n = 1; n <= MAX_ITER; n++) {
    ap += 1
    del *= x / ap
    sum += del
    if (Math.abs(del) < Math.abs(sum) * EPS) break
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a))
}

function gammaCf(a: number, x: number): number {
  let b = x + 1 - a
  let c = 1 / Number.MIN_VALUE
  let d = 1 / b
  let h = d
  for (let i = 1; i <= MAX_ITER; i++) {
    const an = -i * (i - a)
    b += 2
    d = an * d + b
    if (Math.abs(d) < Number.MIN_VALUE) d = Number.MIN_VALUE
    c = b + an / c
    if (Math.abs(c) < Number.MIN_VALUE) c = Number.MIN_VALUE
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < EPS) break
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h
}

/** Regularized lower incomplete gamma P(a,x). */
export function gammaP(a: number, x: number): number {
  if (a <= 0 || x < 0) return Number.NaN
  if (x === 0) return 0
  if (x < a + 1) return gammaSeries(a, x)
  return 1 - gammaCf(a, x)
}

/** Regularized upper incomplete gamma Q(a,x) = 1 - P. */
export function gammaQ(a: number, x: number): number {
  if (a <= 0 || x < 0) return Number.NaN
  if (x === 0) return 1
  if (x < a + 1) return 1 - gammaSeries(a, x)
  return gammaCf(a, x)
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < Number.MIN_VALUE) d = Number.MIN_VALUE
  d = 1 / d
  let h = d
  for (let m = 1; m <= MAX_ITER; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < Number.MIN_VALUE) d = Number.MIN_VALUE
    c = 1 + aa / c
    if (Math.abs(c) < Number.MIN_VALUE) c = Number.MIN_VALUE
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < Number.MIN_VALUE) d = Number.MIN_VALUE
    c = 1 + aa / c
    if (Math.abs(c) < Number.MIN_VALUE) c = Number.MIN_VALUE
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < EPS) break
  }
  return h
}

/** Regularized incomplete beta I_x(a,b). */
export function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log(1 - x),
  )
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(a, b, x)) / a
  }
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b
}

/** Chi-square survival function P(X >= x) with df degrees of freedom. */
export function chiSquareSurvival(x: number, df: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(df) || df <= 0) return Number.NaN
  if (x <= 0) return 1
  return gammaQ(df / 2, x / 2)
}

export function chiSquareCdf(x: number, df: number): number {
  const s = chiSquareSurvival(x, df)
  return Number.isFinite(s) ? 1 - s : Number.NaN
}
