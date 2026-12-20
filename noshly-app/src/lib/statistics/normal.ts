/**
 * Standard normal utilities.
 *
 * CDF / survival: complementary error function via a Chebyshev approximation
 * (Numerical Recipes erfccheb). Survival is computed directly to avoid
 * 1 - Phi(z) cancellation in the tails.
 *
 * Inverse: Peter Acklam's rational approximation, refined with one Newton step
 * using the density and CDF.
 */

const SQRT2 = Math.SQRT2
const SQRT2PI = Math.sqrt(2 * Math.PI)

export function normalPdf(z: number): number {
  if (!Number.isFinite(z)) return Number.NaN
  return Math.exp(-0.5 * z * z) / SQRT2PI
}

/** Complementary error function. */
export function erfc(x: number): number {
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277)))))))),
    )
  return x >= 0 ? ans : 2 - ans
}

/** P(Z > z) for Z ~ N(0,1). Stable for large |z|. */
export function normalSurvival(z: number): number {
  if (!Number.isFinite(z)) return Number.NaN
  if (z === Number.POSITIVE_INFINITY) return 0
  if (z === Number.NEGATIVE_INFINITY) return 1
  return 0.5 * erfc(z / SQRT2)
}

/** Phi(z) = P(Z <= z). */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return Number.NaN
  if (z === Number.POSITIVE_INFINITY) return 1
  if (z === Number.NEGATIVE_INFINITY) return 0
  if (z === 0) return 0.5
  if (z >= 0) return 1 - normalSurvival(z)
  return normalSurvival(-z)
}

const ACKLAM_A = [
  -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
  1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
]
const ACKLAM_B = [
  -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
  6.680131188771972e1, -1.328068155288572e1,
]
const ACKLAM_C = [
  -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
  -2.549732539343734, 4.374664141464968, 2.938163982698783,
]
const ACKLAM_D = [
  7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
  3.754408661907416,
]

function acklamInverse(p: number): number {
  const plow = 0.02425
  const phigh = 1 - plow
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p))
    return (
      (((((ACKLAM_C[0]! * q + ACKLAM_C[1]!) * q + ACKLAM_C[2]!) * q +
        ACKLAM_C[3]!) *
        q +
        ACKLAM_C[4]!) *
        q +
        ACKLAM_C[5]!) /
      ((((ACKLAM_D[0]! * q + ACKLAM_D[1]!) * q + ACKLAM_D[2]!) * q +
        ACKLAM_D[3]!) *
        q +
        1)
    )
  }
  if (p > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - p))
    return -(
      (((((ACKLAM_C[0]! * q + ACKLAM_C[1]!) * q + ACKLAM_C[2]!) * q +
        ACKLAM_C[3]!) *
        q +
        ACKLAM_C[4]!) *
        q +
        ACKLAM_C[5]!) /
      ((((ACKLAM_D[0]! * q + ACKLAM_D[1]!) * q + ACKLAM_D[2]!) * q +
        ACKLAM_D[3]!) *
        q +
        1)
    )
  }
  const q = p - 0.5
  const r = q * q
  return (
    ((((((ACKLAM_A[0]! * r + ACKLAM_A[1]!) * r + ACKLAM_A[2]!) * r +
      ACKLAM_A[3]!) *
      r +
      ACKLAM_A[4]!) *
      r +
      ACKLAM_A[5]!) *
      q) /
    (((((ACKLAM_B[0]! * r + ACKLAM_B[1]!) * r + ACKLAM_B[2]!) * r +
      ACKLAM_B[3]!) *
      r +
      ACKLAM_B[4]!) *
      r +
      1)
  )
}

/**
 * Inverse Phi(p) for p in (0,1). Returns NaN for invalid p.
 */
export function inverseNormalCdf(p: number): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) return Number.NaN
  let z = acklamInverse(p)
  for (let i = 0; i < 3; i++) {
    const err = normalCdf(z) - p
    const dens = normalPdf(z)
    if (!(dens > 0)) break
    const u = err / dens
    z = z - u / (1 + (z * u) / 2)
  }
  return z
}

export function twoSidedNormalP(zAbs: number): number {
  if (!Number.isFinite(zAbs)) return Number.NaN
  return 2 * normalSurvival(Math.abs(zAbs))
}
