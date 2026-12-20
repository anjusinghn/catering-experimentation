import { useMemo } from 'react'
import type { ChartConfiguration } from 'chart.js'
import type { ReportOk } from '../../server/reports/build-report'
import {
  formatCount,
  formatNumber,
  formatP,
  formatPct,
  formatUsd,
} from '../../lib/reports/format'
import { Kpi } from './Kpi'
import { ReportChart } from './ReportChart'
import { ConfidenceIntervalBar } from './ConfidenceIntervalBar'
import { LAB_SERIES } from '../../lib/reports/colors'
import {
  analysisStatusLabel,
  flagListLabel,
  humanizeToken,
} from '../../lib/reports/labels'

function judgmentLabel(value: string | null | undefined): string {
  if (!value) return 'Unavailable'
  if (value === 'unresolved') return 'Unresolved direction'
  if (value === 'positive') return 'Positive effect'
  if (value === 'negative') return 'Negative effect'
  if (value === 'established') return 'Practical equivalence established'
  if (value === 'not_established') return 'Practical equivalence not established'
  return value
}

export function ResultsView({ report }: { report: ReportOk }) {
  const analysis = report.analysis
  const normal = analysis?.normalApproximation
  const welch = analysis?.welchTReference
  const tost = analysis?.tostNormal
  const target = analysis?.planning.configuredSampleTargetPerArm ?? 157_000
  const nA = analysis?.nA ?? null
  const nB = analysis?.nB ?? null

  const meanChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'bar',
      data: {
        labels: ['A control', 'B treatment'],
        datasets: [
          {
            label: 'Mean bookings per included visitor (USD)',
            data: [
              report.armSummaries?.A.meanUsd ?? analysis?.descriptive.meanUsdA ?? null,
              report.armSummaries?.B.meanUsd ?? analysis?.descriptive.meanUsdB ?? null,
            ],
            backgroundColor: [LAB_SERIES.A, LAB_SERIES.B],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, title: { display: true, text: 'USD' } } },
      },
    }),
    [
      report.armSummaries?.A.meanUsd,
      report.armSummaries?.B.meanUsd,
      analysis?.descriptive.meanUsdA,
      analysis?.descriptive.meanUsdB,
    ],
  )

  const progressChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'bar',
      data: {
        labels: ['A mature', 'B mature'],
        datasets: [
          {
            label: 'Percent of 157,000 target',
            data: [
              nA == null ? null : (nA / target) * 100,
              nB == null ? null : (nB / target) * 100,
            ],
            backgroundColor: [LAB_SERIES.A, LAB_SERIES.B],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: {
            beginAtZero: true,
            suggestedMax: Math.max(
              100,
              nA == null ? 0 : (nA / target) * 100,
              nB == null ? 0 : (nB / target) * 100,
            ),
            title: { display: true, text: '% of sample target' },
          },
        },
      },
    }),
    [nA, nB, target],
  )

  const eqChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'bar',
      data: {
        labels: ['Practical bounds', 'Equivalence interval'],
        datasets: [
          {
            label: 'Interval (USD)',
            data: [
              tost ? [-tost.epsilon, tost.epsilon] : null,
              tost?.ciLower == null || tost?.ciUpper == null
                ? null
                : [tost.ciLower, tost.ciUpper],
            ],
            backgroundColor: [LAB_SERIES.OUT, LAB_SERIES.B],
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { title: { display: true, text: 'USD' } },
        },
      },
    }),
    [tost, normal?.effect],
  )

  const distChart = useMemo<ChartConfiguration>(() => {
    const aMean = report.armSummaries?.A.meanUsd ?? analysis?.descriptive.meanUsdA
    const bMean = report.armSummaries?.B.meanUsd ?? analysis?.descriptive.meanUsdB
    const aSd = report.armSummaries?.A.stdDev ?? null
    const bSd = report.armSummaries?.B.stdDev ?? null
    return {
      type: 'bar',
      data: {
        labels: ['A mean', 'A SD', 'B mean', 'B SD'],
        datasets: [
          {
            label: 'Outcome location and spread (USD)',
            data: [aMean ?? null, aSd, bMean ?? null, bSd],
            backgroundColor: [LAB_SERIES.A, '#b7efd0', LAB_SERIES.B, '#9ca3af'],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
      },
    }
  }, [analysis])

  if (!analysis || !normal) {
    return (
      <div className="lab-state" role="status">
        Analysis is unavailable for this report. Metrics are not shown as zero.
      </div>
    )
  }

  const insufficient = normal.status === 'insufficient_data' || (nA ?? 0) < 2 || (nB ?? 0) < 2
  const ciLevelPct = Math.round((normal.ciLevel ?? 0.95) * 100)
  const eqLevelPct = Math.round((tost?.ciLevel ?? 0.9) * 100)

  return (
    <>
      {report.analysisStatus === 'interim_exploratory' ? (
        <p className="lab-banner" role="status">
          Interim analysis. The frozen stopping rule requires {formatCount(target)} mature
          included visitors per arm and complete outcome windows. These figures are
          exploratory and are not a final experiment decision.
        </p>
      ) : report.provenance === 'reference_statistical_fixture' ? (
        <p className="lab-banner lab-banner--neutral" role="status">
          Labeled fixture sample size is at or above the frozen target. These figures are
          summary statistics for teaching inference, not live D1 measurements and not a
          causal experiment decision.
        </p>
      ) : (
        <p className="lab-banner lab-banner--neutral" role="status">
          Sample target reached with no pending inclusions. Quality diagnostics still
          determine whether a causal conclusion is supportable.
        </p>
      )}
      {report.qualityFlags.length > 0 ? (
        <p className="lab-banner" role="alert">
          Serious data-quality flags: {flagListLabel(report.qualityFlags)}. Do not treat
          this as a trustworthy causal result until assignment and inclusion integrity are
          investigated.
        </p>
      ) : null}
      {insufficient ? (
        <p className="lab-banner lab-banner--neutral">
          Inference is unavailable because each arm needs at least two mature included
          visitors. Unavailable quantities stay labeled unavailable rather than zero.
        </p>
      ) : null}

      <div className="lab-kpis">
        <Kpi
          label="Absolute effect"
          value={formatUsd(normal.effect)}
          hint="Mean B minus mean A, in dollars per mature included visitor."
        />
        <Kpi
          label="Relative lift"
          value={formatPct(normal.relativeLift)}
          hint="Absolute effect divided by the control mean. Undefined if the control mean is zero."
        />
        <Kpi
          label={`${ciLevelPct}% CI`}
          value={
            normal.ciLower == null || normal.ciUpper == null
              ? 'Unavailable'
              : `${formatUsd(normal.ciLower)} to ${formatUsd(normal.ciUpper)}`
          }
          hint="Normal-approximation confidence interval at the configured alpha."
        />
        <Kpi
          label="Two-sided p"
          value={formatP(normal.pTwoSided)}
          hint="A p-value above 0.05 is not proof of no effect."
        />
      </div>

      <details className="lab-panel lab-details">
        <summary>Hypothesis and frozen plan</summary>
        <p>
          Does showing a Regular / Catering toggle increase gross bookings per included
          visitor versus the regular-menu control?
        </p>
        <div className="lab-table-wrap">
          <table className="lab-table">
            <tbody>
              <tr>
                <th>Version</th>
                <td>
                  {report.experimentId} v{report.experimentVersion}
                </td>
              </tr>
              <tr>
                <th>Digest</th>
                <td>{report.configDigest ?? 'Unavailable for fixture views'}</td>
              </tr>
              <tr>
                <th>Control / treatment</th>
                <td>A: regular menu. B: regular menu with catering toggle.</td>
              </tr>
              <tr>
                <th>Population</th>
                <td>{report.populationDefinition}</td>
              </tr>
              <tr>
                <th>Window / lag</th>
                <td>
                  {report.observationWindowDays}-day window + {report.maturityLagDays}-day
                  lag ({report.maturityPolicyVersion})
                </td>
              </tr>
              <tr>
                <th>Cutoff</th>
                <td>{new Date(report.analysisCutoffMs).toISOString()}</td>
              </tr>
              <tr>
                <th>Sample target</th>
                <td>{formatCount(target)} mature included visitors per arm</td>
              </tr>
              <tr>
                <th>Pending / mature</th>
                <td>
                  {formatCount(report.pendingInclusions)} pending ·{' '}
                  {formatCount(report.matureInclusions)} mature
                </td>
              </tr>
              <tr>
                <th>Status</th>
                <td>{analysisStatusLabel(report.analysisStatus)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>

      <div className="lab-grid-2 lab-grid-2--equal">
        <section className="lab-panel">
          <h3>Bookings per visitor</h3>
          <ReportChart config={meanChart} label="A/B bookings per visitor" />
        </section>
        <section className="lab-panel">
          <h3>Sample progress</h3>
          <p className="lab-note">
            Observed and isolated demo samples are far below the 157,000-per-arm
            target, so bars can look nearly empty. Fixture views can exceed 100%.
          </p>
          <ReportChart config={progressChart} label="Sample progress against target" />
        </section>
        <section className="lab-panel">
          <h3>Effect and confidence interval</h3>
          <p className="lab-note">Effect estimate (USD) with the calculated confidence interval.</p>
          <ConfidenceIntervalBar
            lower={normal.ciLower}
            upper={normal.ciUpper}
            effect={normal.effect}
            levelPct={ciLevelPct}
          />
        </section>
        <section className="lab-panel">
          <h3>Equivalence interval vs bounds</h3>
          <ReportChart config={eqChart} label="Equivalence interval against practical bounds" />
        </section>
      </div>

      <section className="lab-panel" style={{ marginBottom: '1rem' }}>
        <h3>Outcome location and spread</h3>
        <ReportChart config={distChart} label="Outcome mean and standard deviation by arm" />
      </section>

      <section className="lab-panel" style={{ marginBottom: '1rem' }}>
        <h2>Arm comparison</h2>
        <div className="lab-table-wrap">
          <table className="lab-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>A</th>
                <th>B</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Mature included visitors</td>
                <td>{formatCount(report.armSummaries?.A.matureIncluded)}</td>
                <td>{formatCount(report.armSummaries?.B.matureIncluded)}</td>
              </tr>
              <tr>
                <td>Purchasing visitors</td>
                <td>
                  {report.armSummaries?.A.matureIncluded
                    ? formatCount(report.armSummaries.A.purchasingVisitors)
                    : 'Unavailable'}
                </td>
                <td>
                  {report.armSummaries?.B.matureIncluded
                    ? formatCount(report.armSummaries.B.purchasingVisitors)
                    : 'Unavailable'}
                </td>
              </tr>
              <tr>
                <td>Conversion</td>
                <td>{formatPct(report.armSummaries?.A.conversion)}</td>
                <td>{formatPct(report.armSummaries?.B.conversion)}</td>
              </tr>
              <tr>
                <td>Order count</td>
                <td>
                  {report.armSummaries?.A.matureIncluded
                    ? formatCount(report.armSummaries.A.orderCount)
                    : 'Unavailable'}
                </td>
                <td>
                  {report.armSummaries?.B.matureIncluded
                    ? formatCount(report.armSummaries.B.orderCount)
                    : 'Unavailable'}
                </td>
              </tr>
              <tr>
                <td>Total gross bookings</td>
                <td>
                  {!report.armSummaries?.A.matureIncluded ||
                  report.armSummaries.A.totalBookingsCents == null
                    ? 'Unavailable'
                    : formatUsd(report.armSummaries.A.totalBookingsCents / 100)}
                </td>
                <td>
                  {!report.armSummaries?.B.matureIncluded ||
                  report.armSummaries.B.totalBookingsCents == null
                    ? 'Unavailable'
                    : formatUsd(report.armSummaries.B.totalBookingsCents / 100)}
                </td>
              </tr>
              <tr>
                <td>Mean bookings / visitor</td>
                <td>{formatUsd(report.armSummaries?.A.meanUsd)}</td>
                <td>{formatUsd(report.armSummaries?.B.meanUsd)}</td>
              </tr>
              <tr>
                <td>Sample variance</td>
                <td>{formatNumber(report.armSummaries?.A.variance, 3)}</td>
                <td>{formatNumber(report.armSummaries?.B.variance, 3)}</td>
              </tr>
              <tr>
                <td>Standard deviation</td>
                <td>{formatUsd(report.armSummaries?.A.stdDev)}</td>
                <td>{formatUsd(report.armSummaries?.B.stdDev)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="lab-panel" style={{ marginBottom: '1rem' }}>
        <h2>Normal-approximation inference (primary)</h2>
        <div className="lab-table-wrap">
          <table className="lab-table">
            <tbody>
              <tr>
                <th>Standard error</th>
                <td>{formatUsd(normal.se, 4)}</td>
              </tr>
              <tr>
                <th>Test statistic</th>
                <td>{formatNumber(normal.statistic, 3)}</td>
              </tr>
              <tr>
                <th>Degrees of freedom</th>
                <td>Not used (normal approximation)</td>
              </tr>
              <tr>
                <th>Two-sided p-value</th>
                <td>{formatP(normal.pTwoSided)}</td>
              </tr>
              <tr>
                <th>{ciLevelPct}% confidence interval</th>
                <td>
                  {normal.ciLower == null
                    ? 'Unavailable'
                    : `${formatUsd(normal.ciLower, 4)} to ${formatUsd(normal.ciUpper, 4)}`}
                </td>
              </tr>
              <tr>
                <th>{eqLevelPct}% equivalence interval</th>
                <td>
                  {tost?.ciLower == null
                    ? 'Unavailable'
                    : `${formatUsd(tost.ciLower, 4)} to ${formatUsd(tost.ciUpper, 4)}`}
                </td>
              </tr>
              <tr>
                <th>Practical bounds</th>
                <td>
                  {tost ? `${formatUsd(-tost.epsilon)} to ${formatUsd(tost.epsilon)}` : 'Unavailable'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <details className="lab-panel lab-details">
        <summary>Welch t reference (separate)</summary>
        <p className="lab-note">
          Welch inference is a labeled reference. It is not substituted for the primary
          normal approximation.
          {welch?.status === 'insufficient_data'
            ? ' This reference is unavailable until each arm has enough mature visitors.'
            : ''}
        </p>
        <div className="lab-table-wrap">
          <table className="lab-table">
            <tbody>
              <tr>
                <th>Status</th>
                <td>{humanizeToken(welch?.status)}</td>
              </tr>
              <tr>
                <th>Statistic / df</th>
                <td>
                  {formatNumber(welch?.statistic, 3)} / {formatNumber(welch?.df, 1)}
                </td>
              </tr>
              <tr>
                <th>p-value</th>
                <td>{formatP(welch?.pTwoSided)}</td>
              </tr>
              <tr>
                <th>CI</th>
                <td>
                  {welch?.ciLower == null
                    ? 'Unavailable'
                    : `${formatUsd(welch.ciLower, 4)} to ${formatUsd(welch.ciUpper, 4)}`}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>

      <div className="lab-judgments" style={{ marginBottom: '1rem' }}>
        <div className="lab-judgment">
          <strong>Direction judgment</strong>
          {insufficient
            ? 'Insufficient data'
            : judgmentLabel(normal.direction)}
          <p className="lab-note">
            Direction uses whether the confidence interval excludes zero. An unresolved
            interval is not evidence of no effect.
          </p>
        </div>
        <div className="lab-judgment">
          <strong>Practical equivalence judgment</strong>
          {insufficient ? 'Unavailable' : judgmentLabel(tost?.equivalent)}
          <p className="lab-note">
            Equivalence requires the {eqLevelPct}% interval to lie inside the prespecified
            bounds. A nonsignificant difference test is not equivalence.
          </p>
        </div>
      </div>

      <details className="lab-panel lab-details">
        <summary>Demonstration noninferiority</summary>
        <p className="lab-note">
          Optional demonstration analysis with margin $0.10. This is not the frozen v1
          primary rule. Judgment:{' '}
          {humanizeToken(analysis.noninferiority.judgment)}.
        </p>
      </details>
    </>
  )
}
