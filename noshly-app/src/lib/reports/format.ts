/** Display helpers. Null/undefined stay unavailable — never coerced to zero. */

export function formatUsd(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable'
  const sign = value < 0 ? '−' : ''
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

export function formatNumber(
  value: number | null | undefined,
  digits = 4,
): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable'
  return value.toFixed(digits)
}

export function formatPct(
  value: number | null | undefined,
  digits = 2,
): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable'
  return `${(value * 100).toFixed(digits)}%`
}

export function formatCount(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable'
  return Math.round(value).toLocaleString('en-US')
}

/** Required visitors are whole people; always round the requirement up. */
export function requiredVisitorCount(
  value: number | null | undefined,
): number | null {
  if (value == null || !Number.isFinite(value)) return null
  return Math.ceil(value)
}

export function formatRequiredCount(value: number | null | undefined): string {
  const n = requiredVisitorCount(value)
  if (n == null) return 'Unavailable'
  return n.toLocaleString('en-US')
}

export function formatP(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable'
  if (value < 0.0001) return value.toExponential(3)
  return value.toFixed(4)
}

export function redactId(id: string): string {
  if (id.length <= 8) return `${id.slice(0, 2)}…`
  return `${id.slice(0, 6)}…${id.slice(-4)}`
}
