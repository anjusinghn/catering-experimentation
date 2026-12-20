import { useMemo, useState } from 'react'
import type { ChartConfiguration } from 'chart.js'
import {
  PLANNER_DEFAULTS,
  runPlanner,
  type PlannerInputs,
} from '../../lib/reports/planner'
import {
  formatCount,
  formatNumber,
  formatPct,
  formatRequiredCount,
  formatUsd,
  requiredVisitorCount,
} from '../../lib/reports/format'
import { Kpi } from './Kpi'
import { ReportChart } from './ReportChart'
import { LAB_SERIES } from '../../lib/reports/colors'

function Field({
  label,
  hint,
  value,
  onChange,
  step = 'any',
}: {
  label: string
  hint?: string
  value: number
  onChange: (n: number) => void
  step?: string
}) {
  return (
    <label className="lab-field">
      <span>
        {label} {hint ? <em>{hint}</em> : null}
      </span>
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

export function PlannerView() {
  const [input, setInput] = useState<PlannerInputs>(PLANNER_DEFAULTS)
  const planned = useMemo(() => runPlanner(input), [input])
  const result = planned.result

  const set = (patch: Partial<PlannerInputs>) =>
    setInput((prev) => ({ ...prev, ...patch }))

  const powerEffectChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'line',
      data: {
        labels: (result?.powerByEffect ?? []).map((p) => p.effect.toFixed(2)),
        datasets: [
          {
            label: 'Prospective power',
            data: (result?.powerByEffect ?? []).map((p) => p.power),
            borderColor: LAB_SERIES.A,
            backgroundColor: LAB_SERIES.A,
            tension: 0.2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 0, max: 1 } },
      },
    }),
    [result],
  )

  const powerNChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'line',
      data: {
        labels: (result?.powerBySampleSize ?? []).map((p) => String(p.nPerArm)),
        datasets: [
          {
            label: 'Power vs n per arm',
            data: (result?.powerBySampleSize ?? []).map((p) => p.power),
            borderColor: LAB_SERIES.B,
            tension: 0.2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 0, max: 1 } },
      },
    }),
    [result],
  )

  const mdeChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'line',
      data: {
        labels: (result?.nVsMde ?? []).map((p) => formatUsd(p.effect)),
        datasets: [
          {
            label: 'n per arm vs MDE',
            data: (result?.nVsMde ?? []).map((p) => p.nPerArm),
            borderColor: LAB_SERIES.A,
            tension: 0.15,
          },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false },
    }),
    [result],
  )

  const eqChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'bar',
      data: {
        labels: ['Difference test n/arm', 'Equivalence n/arm'],
        datasets: [
          {
            label: 'Required mature inclusions per arm',
            data: [
              result?.sampleSize.nPerArm ?? null,
              result?.equivalenceSampleSize.nPerArm ?? null,
            ],
            backgroundColor: [LAB_SERIES.A, LAB_SERIES.B],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
      },
    }),
    [result],
  )

  return (
    <>
      <p className="lab-banner lab-banner--neutral">
        Planning assumptions only. Changing these inputs never modifies the frozen v1
        experiment configuration. Traffic and eligibility values are illustrative.
      </p>
      {result ? (
        <div className="lab-kpis lab-kpis--planner">
          <Kpi
            label="Required n / arm"
            value={formatRequiredCount(result.sampleSize.nPerArm)}
          />
          <Kpi
            label="Total inclusions"
            value={
              requiredVisitorCount(result.sampleSize.nPerArm) == null
                ? 'Unavailable'
                : formatCount(requiredVisitorCount(result.sampleSize.nPerArm)! * 2)
            }
          />
          <Kpi
            label="MDE at planned n"
            value={formatUsd(result.mde?.mde)}
          />
          <Kpi
            label="Prospective power"
            value={formatPct(result.powerAtN?.power)}
          />
        </div>
      ) : null}
      <section className="lab-panel" style={{ marginBottom: '1rem' }}>
        <h2>Planner inputs</h2>
        <div className="lab-planner-groups">
          <fieldset className="lab-fieldset">
            <legend>Outcome assumptions</legend>
            <div className="lab-planner-grid">
              <Field
                label="Baseline mean (USD)"
                value={input.baselineUsd}
                onChange={(baselineUsd) =>
                  set({
                    baselineUsd,
                    effectUsd:
                      input.liftPct == null ? input.effectUsd : (baselineUsd * input.liftPct) / 100,
                  })
                }
              />
              <Field
                label="Spending SD (USD)"
                value={input.sdUsd}
                onChange={(sdUsd) => set({ sdUsd })}
              />
              <Field
                label="Absolute effect (USD)"
                value={input.effectUsd}
                onChange={(effectUsd) =>
                  set({
                    effectUsd,
                    liftPct: input.baselineUsd > 0 ? (effectUsd / input.baselineUsd) * 100 : null,
                  })
                }
              />
              <Field
                label="Percentage lift"
                value={input.liftPct ?? 0}
                onChange={(liftPct) =>
                  set({
                    liftPct,
                    effectUsd: (input.baselineUsd * liftPct) / 100,
                  })
                }
              />
            </div>
          </fieldset>
          <fieldset className="lab-fieldset">
            <legend>Statistical settings</legend>
            <div className="lab-planner-grid">
              <Field label="Alpha" value={input.alpha} onChange={(alpha) => set({ alpha })} />
              <Field label="Target power" value={input.power} onChange={(power) => set({ power })} />
              <Field
                label="Equivalence margin (USD)"
                value={input.epsilon}
                onChange={(epsilon) => set({ epsilon })}
              />
            </div>
          </fieldset>
          <fieldset className="lab-fieldset">
            <legend>Traffic and timing</legend>
            <div className="lab-planner-grid">
              <Field
                label="Rollout fraction"
                hint="illustrative"
                value={input.trafficFraction}
                onChange={(trafficFraction) => set({ trafficFraction })}
              />
              <Field
                label="Allocation A"
                value={input.pA}
                onChange={(pA) => set({ pA, pB: 1 - pA })}
              />
              <Field
                label="Inclusion rate"
                hint="illustrative"
                value={input.inclusionRate}
                onChange={(inclusionRate) => set({ inclusionRate })}
              />
              <Field
                label="Daily new candidates"
                hint="illustrative"
                value={input.dailyNewCandidates}
                onChange={(dailyNewCandidates) => set({ dailyNewCandidates })}
              />
              <Field
                label="Observation window (days)"
                value={input.outcomeWindowDays}
                onChange={(outcomeWindowDays) => set({ outcomeWindowDays })}
              />
              <Field
                label="Maturity lag (days)"
                value={input.maturityLagDays}
                onChange={(maturityLagDays) => set({ maturityLagDays })}
              />
            </div>
          </fieldset>
        </div>
        {!planned.validation.ok ? (
          <p className="lab-banner" role="alert">
            {planned.validation.errors.join(' ')}
          </p>
        ) : null}
      </section>

      {result ? (
        <>
          <div className="lab-kpis">
            <Kpi
              label="Daily inclusions A / B"
              value={
                result.duration?.includedAPerDay == null ||
                result.duration?.includedBPerDay == null
                  ? 'Unavailable'
                  : `${formatNumber(result.duration.includedAPerDay, 1)} / ${formatNumber(result.duration.includedBPerDay, 1)}`
              }
            />
            <Kpi
              label="Equivalence n / arm"
              value={formatRequiredCount(result.equivalenceSampleSize.nPerArm)}
            />
            <Kpi
              label="Recruitment days"
              value={
                result.duration?.status === 'infinite'
                  ? 'Infinite'
                  : formatNumber(result.duration?.recruitmentDays, 1)
              }
            />
            <Kpi
              label="Total duration days"
              value={
                result.duration?.status === 'infinite'
                  ? 'Infinite'
                  : formatNumber(result.duration?.totalDays, 1)
              }
            />
          </div>
          <p className="lab-note">
            Candidate traffic required:{' '}
            {result.duration?.candidatesRequired == null
              ? 'Unavailable'
              : result.duration.status === 'infinite'
                ? 'Infinite'
                : formatCount(result.duration.candidatesRequired)}
            . Maturation duration:{' '}
            {formatNumber(result.duration?.maturationDays, 0)} days.
          </p>
          <div className="lab-grid-2">
            <section className="lab-panel">
              <h3>Power vs candidate effect</h3>
              <ReportChart config={powerEffectChart} label="Power versus candidate treatment effect" />
            </section>
            <section className="lab-panel">
              <h3>Power vs sample size</h3>
              <ReportChart config={powerNChart} label="Power versus sample size" />
            </section>
            <section className="lab-panel">
              <h3>Sample size vs MDE</h3>
              <ReportChart config={mdeChart} label="Sample size versus minimum detectable effect" />
            </section>
            <section className="lab-panel">
              <h3>Difference vs equivalence n</h3>
              <ReportChart config={eqChart} label="Difference-test versus equivalence sample requirements" />
            </section>
          </div>
        </>
      ) : (
        <div className="lab-state">Planner outputs are unavailable until inputs validate.</div>
      )}
    </>
  )
}
