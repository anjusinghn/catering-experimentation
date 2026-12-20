import { formatUsd } from '../../lib/reports/format'

export function ConfidenceIntervalBar({
  lower,
  upper,
  effect,
  levelPct,
}: {
  lower: number | null | undefined
  upper: number | null | undefined
  effect: number | null | undefined
  levelPct: number
}) {
  if (lower == null || upper == null || effect == null) {
    return (
      <p className="lab-note">
        The {levelPct}% confidence interval is unavailable. Missing bounds are not
        drawn as a zero-width interval.
      </p>
    )
  }

  const min = Math.min(lower, upper, effect, 0)
  const max = Math.max(lower, upper, effect, 0)
  const pad = Math.max((max - min) * 0.12, 0.25)
  const lo = min - pad
  const hi = max + pad
  const pct = (value: number) => ((value - lo) / (hi - lo)) * 100

  return (
    <div className="ci-bar">
      <div className="ci-bar__track" aria-hidden="true">
        <span className="ci-bar__zero" style={{ left: `${pct(0)}%` }} />
        <span
          className="ci-bar__range"
          style={{
            left: `${pct(Math.min(lower, upper))}%`,
            width: `${Math.max(pct(Math.max(lower, upper)) - pct(Math.min(lower, upper)), 0.8)}%`,
          }}
        />
        <span className="ci-bar__effect" style={{ left: `${pct(effect)}%` }} />
      </div>
      <div className="ci-bar__labels">
        <span>{formatUsd(lower)}</span>
        <span>Effect {formatUsd(effect)}</span>
        <span>{formatUsd(upper)}</span>
      </div>
      <p className="lab-note">
        Horizontal {levelPct}% interval from the existing normal-approximation
        result. Effect estimate (USD) is the treatment-minus-control marker.
      </p>
    </div>
  )
}
