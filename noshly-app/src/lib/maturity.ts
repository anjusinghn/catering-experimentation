/**
 * Observation-window maturity policy. Not part of the frozen experiment JSON.
 * See docs/maturity-policy.md.
 */

export const MATURITY_LAG_DAYS = 2
export const MATURITY_POLICY_VERSION = 'window14-lag2-v1'

export const MS_PER_DAY = 24 * 60 * 60 * 1000

export type OrderStatus = 'placed' | 'adjusted' | 'cancelled'

export function observationDeadlineMs(
  includedAtMs: number,
  outcomeWindowDays: number,
): number {
  return includedAtMs + outcomeWindowDays * MS_PER_DAY
}

export function maturityCutoffMs(observationDeadlineMsValue: number): number {
  return observationDeadlineMsValue + MATURITY_LAG_DAYS * MS_PER_DAY
}

export function isInclusionMature(
  observationDeadlineMsValue: number,
  analysisCutoffMs: number,
): boolean {
  return maturityCutoffMs(observationDeadlineMsValue) <= analysisCutoffMs
}

/** Order timestamps that fall inside [includedAt, observationDeadline). */
export function isOrderInObservationWindow(
  orderCreatedAtMs: number,
  includedAtMs: number,
  observationDeadlineMsValue: number,
): boolean {
  return (
    orderCreatedAtMs >= includedAtMs &&
    orderCreatedAtMs < observationDeadlineMsValue
  )
}

/** Adjustments that may enter Y_i for a mature inclusion. */
export function isAdjustmentInMaturityWindow(
  adjustmentCreatedAtMs: number,
  maturityCutoffMsValue: number,
): boolean {
  return adjustmentCreatedAtMs <= maturityCutoffMsValue
}

export function deriveOrderStatus(
  amountCents: number,
  adjustmentSumCents: number,
): OrderStatus {
  const remaining = amountCents + adjustmentSumCents
  if (remaining < 0) {
    throw new Error('remaining order value cannot be negative')
  }
  if (adjustmentSumCents === 0) return 'placed'
  if (remaining === 0) return 'cancelled'
  return 'adjusted'
}
