export function Kpi({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="report-kpi">
      <div className="report-kpi__label">
        {label}
        {hint ? (
          <span className="report-tip" title={hint}>
            ?
          </span>
        ) : null}
      </div>
      <div className="report-kpi__value">{value}</div>
    </div>
  )
}
