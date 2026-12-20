import { useMemo } from 'react'
import type { ChartConfiguration } from 'chart.js'
import { Link } from '@tanstack/react-router'
import type { ReportOk } from '../../server/reports/build-report'
import { formatCount, formatNumber, formatP, formatPct } from '../../lib/reports/format'
import type { SrmResult } from '../../lib/statistics/srm'
import { Kpi } from './Kpi'
import { ReportChart } from './ReportChart'
import { eventNameLabel, flagListLabel, humanizeToken } from '../../lib/reports/labels'
import { LAB_SERIES } from '../../lib/reports/colors'

function FunnelBars({
  includedA,
  includedB,
  rows,
}: {
  includedA: number | null
  includedB: number | null
  rows: Array<{
    name: string
    uniqueVisitorsA: number
    uniqueVisitorsB: number
  }>
}) {
  const steps = [
    {
      name: 'Eligible inclusion',
      a: includedA,
      b: includedB,
    },
    ...rows.map((row) => ({
      name: eventNameLabel(row.name),
      a: row.uniqueVisitorsA,
      b: row.uniqueVisitorsB,
    })),
  ]
  const max = Math.max(
    1,
    ...steps.flatMap((step) => [step.a ?? 0, step.b ?? 0]),
  )

  return (
    <div className="funnel-bars" aria-label="Unique visitor funnel by arm">
      <div className="funnel-bars__legend">
        <span>
          <i style={{ background: LAB_SERIES.A }} /> Control A
        </span>
        <span>
          <i style={{ background: LAB_SERIES.B }} /> Treatment B
        </span>
      </div>
      {steps.map((step) => (
        <div className="funnel-bars__row" key={step.name}>
          <span className="funnel-bars__label">{step.name}</span>
          <div className="funnel-bars__tracks">
            <span
              className="funnel-bars__bar funnel-bars__bar--a"
              style={{ width: `${((step.a ?? 0) / max) * 100}%` }}
            />
            <span
              className="funnel-bars__bar funnel-bars__bar--b"
              style={{ width: `${((step.b ?? 0) / max) * 100}%` }}
            />
          </div>
          <span className="funnel-bars__counts">
            {formatCount(step.a)} / {formatCount(step.b)}
          </span>
        </div>
      ))}
    </div>
  )
}

function SrmTable({ title, srm }: { title: string; srm: SrmResult | null | undefined }) {
  if (!srm) {
    return (
      <section className="lab-panel">
        <h3>{title}</h3>
        <p>SRM diagnostics are unavailable for this report.</p>
      </section>
    )
  }
  return (
    <section className="lab-panel">
      <h3>{title}</h3>
      <p className="lab-note">
        SRM indicates a potential randomization or data-quality problem. It is not a
        treatment-effectiveness result. Diagnostic threshold {srm.alpha}.
      </p>
      <div className="lab-table-wrap">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Observed</th>
              <th>Expected</th>
            </tr>
          </thead>
          <tbody>
            {srm.categories.map((c) => (
              <tr key={c.key}>
                <td>{c.key}</td>
                <td>{formatCount(c.observed)}</td>
                <td>
                  {c.expected == null
                    ? 'Unavailable'
                    : c.expected.toLocaleString('en-US', { maximumFractionDigits: 1 })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="lab-note">
        χ² {formatNumber(srm.chiSquare, 3)} · df {formatNumber(srm.df, 0)} · p{' '}
        {formatP(srm.pValue)} · status {humanizeToken(srm.status)} · method{' '}
        {humanizeToken(srm.method)}
      </p>
    </section>
  )
}

export function QualityView({
  report,
  version,
  page,
  source,
  scenario,
  cutoff,
}: {
  report: ReportOk
  version: string
  page: number
  source: 'd1' | 'fixture' | 'demo'
  scenario?: string
  cutoff?: string
}) {
  const analysis = report.analysis
  const bucketChart = useMemo<ChartConfiguration>(
    () => ({
      type: 'bar',
      data: {
        labels: ['A', 'B', 'OUT'],
        datasets: [
          {
            label: 'Observed buckets',
            data: [
              report.bucketed?.A ?? null,
              report.bucketed?.B ?? null,
              report.bucketed?.OUT ?? null,
            ],
            backgroundColor: [LAB_SERIES.A, LAB_SERIES.B, LAB_SERIES.OUT],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
      },
    }),
    [report.bucketed],
  )

  const frozen = report.frozenConfig as
    | { traffic_fraction?: number; allocation?: { A: number; B: number } }
    | null

  return (
    <>
      <p className="lab-banner lab-banner--neutral">
        Denominators and windows are version-scoped. Funnel events are not assumed to
        arrive in strict sequence. Browser actions are not authoritative bookings.
      </p>
      {report.diagnosticFlags.length > 0 ? (
        <p className="lab-banner" role="status">
          Diagnostic flags: {flagListLabel(report.diagnosticFlags)}. Missing render
          acknowledgments change delivery rates; they do not remove included visitors
          from the primary outcome.
        </p>
      ) : null}
      <div className="lab-kpis">
        <Kpi label="Candidate visitors" value={formatCount(report.candidates)} />
        <Kpi
          label="Rollout fraction"
          value={
            frozen?.traffic_fraction == null
              ? 'Unavailable'
              : formatPct(frozen.traffic_fraction)
          }
          hint="Configured share of candidates selected into A/B."
        />
        <Kpi
          label="A/B allocation"
          value={
            frozen?.allocation
              ? `${formatPct(frozen.allocation.A)} / ${formatPct(frozen.allocation.B)}`
              : 'Unavailable'
          }
          hint="Allocation among selected traffic, not among all candidates."
        />
        <Kpi
          label="Included A / B"
          value={`${formatCount(report.included?.A)} / ${formatCount(report.included?.B)}`}
        />
        <Kpi
          label="Pending / mature"
          value={`${formatCount(report.pendingInclusions)} / ${formatCount(report.matureInclusions)}`}
        />
      </div>

      <div className="lab-grid-2">
        <section className="lab-panel">
          <h3>A/B/OUT buckets</h3>
          {report.bucketed ? (
            <>
              <ReportChart config={bucketChart} label="Observed A B OUT assignment counts" />
              <div className="lab-table-wrap">
                <table className="lab-table">
                  <thead>
                    <tr>
                      <th>Arm</th>
                      <th>Observed</th>
                      <th>Expected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analysis?.srmBucketing?.categories ?? []).map((c) => (
                      <tr key={c.key}>
                        <td>{c.key}</td>
                        <td>{formatCount(c.observed)}</td>
                        <td>
                          {c.expected == null
                            ? 'Unavailable'
                            : c.expected.toLocaleString('en-US', {
                                maximumFractionDigits: 1,
                              })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p>Bucket counts unavailable.</p>
          )}
        </section>
        <section className="lab-panel">
          <h3>Inclusion and render rates</h3>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <tbody>
                <tr>
                  <th>Inclusion rate A</th>
                  <td>{formatPct(analysis?.inclusionRateA)}</td>
                </tr>
                <tr>
                  <th>Inclusion rate B</th>
                  <td>{formatPct(analysis?.inclusionRateB)}</td>
                </tr>
                <tr>
                  <th>Render ack rate A</th>
                  <td>{formatPct(analysis?.renderAckRateA)}</td>
                </tr>
                <tr>
                  <th>Render ack rate B</th>
                  <td>{formatPct(analysis?.renderAckRateB)}</td>
                </tr>
                <tr>
                  <th>Missing render acks A/B</th>
                  <td>
                    {formatCount(report.missingRenderAcks?.A)} /{' '}
                    {formatCount(report.missingRenderAcks?.B)}
                  </td>
                </tr>
                <tr>
                  <th>Render ack counts A/B</th>
                  <td>
                    {formatCount(report.diagnostics?.renderAcksA)} /{' '}
                    {formatCount(report.diagnostics?.renderAcksB)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="lab-grid-2">
        <SrmTable title="Bucketing SRM" srm={analysis?.srmBucketing} />
        <SrmTable title="Inclusion SRM" srm={analysis?.srmInclusion} />
      </div>

      <section className="lab-panel" style={{ marginBottom: '1rem' }}>
        <h3>Unique-visitor funnel</h3>
        <p className="lab-note">
          Browser-observed actions are separate from server purchasing visitors. Catering
          selection is listed after the shared funnel because it cannot occur in control.
        </p>
        {report.funnel ? (
          <>
            <FunnelBars
              includedA={report.included?.A ?? null}
              includedB={report.included?.B ?? null}
              rows={report.funnel}
            />
            <div className="lab-table-wrap">
              <table className="lab-table">
                <thead>
                  <tr>
                    <th>Step</th>
                    <th>Source</th>
                    <th>A</th>
                    <th>B</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{eventNameLabel('eligible_inclusion')}</td>
                    <td>Server</td>
                    <td>{formatCount(report.included?.A)}</td>
                    <td>{formatCount(report.included?.B)}</td>
                  </tr>
                  {report.funnel.map((row) => (
                    <tr key={row.name}>
                      <td>{eventNameLabel(row.name)}</td>
                      <td>{humanizeToken(row.source)}</td>
                      <td>{formatCount(row.uniqueVisitorsA)}</td>
                      <td>{formatCount(row.uniqueVisitorsB)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p>Funnel rows are unavailable for summary fixtures.</p>
        )}
      </section>

      <section className="lab-panel" style={{ marginBottom: '1rem' }}>
        <h3>Lifecycle and order reconciliation</h3>
        <div className="lab-table-wrap">
          <table className="lab-table">
            <tbody>
              <tr>
                <th>Assignment rows / bucket events</th>
                <td>
                  {formatCount(report.diagnostics?.assignmentRows)} /{' '}
                  {formatCount(report.diagnostics?.bucketEvents)}
                </td>
              </tr>
              <tr>
                <th>Inclusion rows / include events</th>
                <td>
                  {formatCount(report.diagnostics?.inclusionRows)} /{' '}
                  {formatCount(report.diagnostics?.includeEvents)}
                </td>
              </tr>
              <tr>
                <th>Orders / unique idempotency keys</th>
                <td>
                  {formatCount(report.orders?.orderCount)} /{' '}
                  {formatCount(report.orders?.uniqueIdempotencyKeys)}
                </td>
              </tr>
              <tr>
                <th>Adjustments</th>
                <td>
                  {formatCount(report.orders?.adjustmentCount)} ·{' '}
                  {report.orders
                    ? `${report.orders.adjustmentCents} cents`
                    : 'Unavailable'}
                </td>
              </tr>
              <tr>
                <th>Net booking cents</th>
                <td>
                  {report.orders
                    ? `${report.orders.netAmountCents} cents`
                    : 'Unavailable'}
                </td>
              </tr>
              <tr>
                <th>Rejected events</th>
                <td>
                  {report.unavailableCounters.rejectedEvents === 'unavailable'
                    ? 'Unavailable'
                    : formatCount(report.unavailableCounters.rejectedEvents)}
                </td>
              </tr>
              <tr>
                <th>Duplicate event attempts</th>
                <td>
                  {report.unavailableCounters.duplicateEventAttempts === 'unavailable'
                    ? 'Unavailable'
                    : formatCount(report.unavailableCounters.duplicateEventAttempts)}
                </td>
              </tr>
              <tr>
                <th>Duplicate order attempts</th>
                <td>
                  {report.unavailableCounters.duplicateOrderAttempts === 'unavailable'
                    ? 'Unavailable'
                    : formatCount(report.unavailableCounters.duplicateOrderAttempts)}
                </td>
              </tr>
              <tr>
                <th>Unattributed rejected events</th>
                <td>
                  {report.unavailableCounters.unattributedRejectedEvents ===
                  'unavailable'
                    ? 'Unavailable'
                    : formatCount(
                        report.unavailableCounters.unattributedRejectedEvents,
                      )}
                </td>
              </tr>
              <tr>
                <th>Unattributed duplicate event attempts</th>
                <td>
                  {report.unavailableCounters.unattributedDuplicateEventAttempts ===
                  'unavailable'
                    ? 'Unavailable'
                    : formatCount(
                        report.unavailableCounters
                          .unattributedDuplicateEventAttempts,
                      )}
                </td>
              </tr>
              <tr>
                <th>Unattributed duplicate order attempts</th>
                <td>
                  {report.unavailableCounters.unattributedDuplicateOrderAttempts ===
                  'unavailable'
                    ? 'Unavailable'
                    : formatCount(
                        report.unavailableCounters
                          .unattributedDuplicateOrderAttempts,
                      )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="lab-note">{report.unavailableCounters.note}</p>
      </section>

      <section className="lab-panel">
        <h3>Raw event drilldown</h3>
        <p className="lab-note">
          Identifiers are redacted. Pagination is bounded to 25 rows. Window: version
          lifetime of stored browser events.
        </p>
        {report.drilldown ? (
          <>
            <div className="lab-table-wrap">
              <table className="lab-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Name</th>
                    <th>Visitor</th>
                    <th>Received</th>
                  </tr>
                </thead>
                <tbody>
                  {report.drilldown.rows.map((row) => (
                    <tr key={row.eventId}>
                      <td>{row.eventId.slice(0, 8)}…</td>
                      <td>{eventNameLabel(row.name)}</td>
                      <td>{row.visitor}</td>
                      <td>{new Date(row.receivedAt).toISOString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="lab-nav">
              {page > 1 ? (
                <Link
                  to="/reports/$version"
                  params={{ version }}
                  search={{
                    view: 'quality',
                    source,
                    scenario,
                    cutoff,
                    page: page - 1,
                  }}
                >
                  Previous
                </Link>
              ) : null}
              <span className="lab-pill">
                Page {page} · {formatCount(report.drilldown.total)} browser events
              </span>
              {page * 25 < report.drilldown.total ? (
                <Link
                  to="/reports/$version"
                  params={{ version }}
                  search={{
                    view: 'quality',
                    source,
                    scenario,
                    cutoff,
                    page: page + 1,
                  }}
                >
                  Next
                </Link>
              ) : null}
            </div>
          </>
        ) : (
          <p>Drilldown is unavailable for this provenance.</p>
        )}
      </section>
    </>
  )
}
