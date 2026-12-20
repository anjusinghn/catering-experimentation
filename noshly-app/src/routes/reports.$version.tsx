import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { FIXTURE_SCENARIOS, type FixtureScenario } from '../lib/reports/fixtures'
import type { ReportSource, ReportView } from '../lib/search'
import { fetchExperimentReport } from '../server/reports/load'
import { PlannerView } from '../components/reports/PlannerView'
import { QualityView } from '../components/reports/QualityView'
import { ResultsView } from '../components/reports/ResultsView'
import {
  defaultReportScenario,
  defaultReportSource,
  DEMO_UNAVAILABLE_FIXTURE_HINT,
  observedReportsAllowed,
  PUBLIC_OBSERVED_REPORT_MESSAGE,
  publicObservedReportBlocked,
} from '../lib/reports/access'
import {
  analysisStatusLabel,
  provenanceLabel,
  reportSourceLabel,
  scenarioLabel,
} from '../lib/reports/labels'
import reportsCss from '../reports.css?url'

function parseCutoff(raw: string | undefined):
  | { ok: true; cutoffMs: number }
  | { ok: false } {
  if (!raw || raw === 'now') return { ok: true, cutoffMs: Date.now() }
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return { ok: false }
  return { ok: true, cutoffMs: n }
}

export const Route = createFileRoute('/reports/$version')({
  loaderDeps: ({ search }) => ({
    view: (search.view ?? 'results') as ReportView,
    source: (search.source ?? defaultReportSource()) as ReportSource,
    scenario:
      search.scenario && search.scenario in FIXTURE_SCENARIOS
        ? (search.scenario as FixtureScenario)
        : undefined,
    cutoff: search.cutoff,
    page: search.page ?? 1,
  }),
  loader: async ({ params, deps }) => {
    const version = Number(params.version)
    const cutoff = parseCutoff(deps.cutoff)
    if (!cutoff.ok) {
      return {
        report: {
          ok: false as const,
          status: 400,
          error: 'invalid_cutoff',
          message:
            'The analysis cutoff is invalid. Metrics are unavailable, not zero.',
        },
        cutoffMs: Date.now(),
        version,
      }
    }
    if (publicObservedReportBlocked(deps.source)) {
      return {
        report: {
          ok: false as const,
          status: 403,
          error: 'observed_reports_restricted',
          message: PUBLIC_OBSERVED_REPORT_MESSAGE,
        },
        cutoffMs: cutoff.cutoffMs,
        version,
      }
    }
    if (deps.view === 'planner') {
      return { report: null, cutoffMs: cutoff.cutoffMs, version }
    }
    const report = await fetchExperimentReport({
      data: {
        version,
        cutoffMs: cutoff.cutoffMs,
        source: deps.source,
        scenario:
          deps.source === 'd1'
            ? null
            : (deps.scenario ?? defaultReportScenario()),
        page: deps.page,
      },
    })
    return { report, cutoffMs: cutoff.cutoffMs, version }
  },
  head: () => ({
    meta: [{ title: 'Noshly Experiment Lab' }],
    links: [{ rel: 'stylesheet', href: reportsCss }],
  }),
  pendingComponent: ReportPendingPage,
  component: ReportsPage,
  errorComponent: ReportErrorPage,
})

function ReportPendingPage() {
  return (
    <div className="lab-shell">
      <div className="lab-state" role="status">
        Loading report…
      </div>
    </div>
  )
}

function ReportsPage() {
  const { version } = Route.useParams()
  const rawSearch = Route.useSearch()
  const search = {
    view: rawSearch.view ?? 'results',
    source: rawSearch.source ?? defaultReportSource(),
    scenario: rawSearch.scenario,
    cutoff: rawSearch.cutoff,
    page: rawSearch.page ?? 1,
  }
  const { report, cutoffMs } = Route.useLoaderData()
  const router = useRouter()
  const scenario = search.scenario ?? defaultReportScenario()
  const [sourceDraft, setSourceDraft] = useState<ReportSource>(search.source)
  useEffect(() => {
    setSourceDraft(search.source)
  }, [search.source])
  const scenarioDisabled = sourceDraft === 'd1'
  const exportBase = `/api/experiments/${version}/report?cutoff=${cutoffMs}&source=${search.source}${
    search.source === 'd1' ? '' : `&scenario=${scenario}`
  }`

  return (
    <div className="lab-shell">
      <div className="lab-top">
        <div>
          <p className="lab-kicker">Noshly Experiment Lab</p>
          <h1 className="lab-title">Catering menu experiment · v{version}</h1>
          <p className="lab-meta">
            {report && report.ok
              ? provenanceLabel(report.provenance)
              : search.view === 'planner'
                ? 'Planning workspace · assumptions, not measurements'
                : 'Report unavailable'}
          </p>
        </div>
        <div className="lab-pills">
          <span
            className={
              report && report.ok && report.analysisStatus === 'interim_exploratory'
                ? 'lab-pill lab-pill--warn'
                : 'lab-pill'
            }
          >
            {report && report.ok
              ? analysisStatusLabel(report.analysisStatus)
              : search.view === 'planner'
                ? 'Planning'
                : 'Unavailable'}
          </span>
          <span
            className={
              search.source === 'd1'
                ? 'lab-pill lab-pill--observed'
                : search.source === 'fixture'
                  ? 'lab-pill lab-pill--fixture'
                  : 'lab-pill lab-pill--demo'
            }
          >
            {search.view === 'planner'
              ? 'Assumptions only'
              : reportSourceLabel(search.source)}
          </span>
        </div>
      </div>

      <nav className="lab-nav" aria-label="Reporting views">
        <Link
          to="/reports/$version"
          params={{ version }}
          search={{ ...search, view: 'results' }}
          aria-current={search.view === 'results' ? 'page' : undefined}
        >
          Experiment results
        </Link>
        <Link
          to="/reports/$version"
          params={{ version }}
          search={{ ...search, view: 'quality' }}
          aria-current={search.view === 'quality' ? 'page' : undefined}
        >
          Behavior and data quality
        </Link>
        <Link
          to="/reports/$version"
          params={{ version }}
          search={{ ...search, view: 'planner' }}
          aria-current={search.view === 'planner' ? 'page' : undefined}
        >
          Experiment planning
        </Link>
      </nav>

      {search.view !== 'planner' ? (
        <form
          key={`${search.source}-${search.view}`}
          className="lab-toolbar"
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const nextSource = String(data.get('source') ?? defaultReportSource()) as ReportSource
            const nextScenario = String(data.get('scenario') ?? defaultReportScenario())
            const cutoffLocal = String(data.get('cutoff') ?? '')
            const cutoff = cutoffLocal
              ? String(new Date(cutoffLocal).getTime())
              : 'now'
            void router.navigate({
              to: '/reports/$version',
              params: { version },
              search: {
                view: search.view,
                source: nextSource,
                scenario: nextSource === 'd1' ? undefined : (nextScenario as FixtureScenario),
                cutoff,
                page: 1,
              },
            })
          }}
        >
          <label>
            Source
            <select
              name="source"
              defaultValue={search.source}
              onChange={(event) =>
                setSourceDraft(event.currentTarget.value as ReportSource)
              }
            >
              {observedReportsAllowed() ? (
                <option value="d1">Live observed data</option>
              ) : null}
              <option value="demo">Isolated synthetic demo</option>
              <option value="fixture">Reference statistical fixture</option>
            </select>
          </label>
          <label>
            Scenario
            <select
              name="scenario"
              defaultValue={scenario}
              disabled={scenarioDisabled}
              aria-disabled={scenarioDisabled}
            >
              {Object.keys(FIXTURE_SCENARIOS).map((key) => (
                <option key={key} value={key}>
                  {scenarioLabel(key)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Analysis cutoff
            <input
              type="datetime-local"
              name="cutoff"
              defaultValue={
                search.cutoff && search.cutoff !== 'now'
                  ? new Date(Number(search.cutoff)).toISOString().slice(0, 16)
                  : ''
              }
            />
          </label>
          <button className="lab-btn" type="submit">
            Apply
          </button>
          <a className="lab-btn" href={`${exportBase}&format=json&download=1`}>
            JSON export
          </a>
          <a className="lab-btn" href={`${exportBase}&format=csv`}>
            CSV export
          </a>
        </form>
      ) : null}

      {search.view !== 'planner' && report && report.ok ? (
        <p
          className={
            report.provenance === 'd1_observed'
              ? 'lab-source lab-source--observed'
              : report.provenance === 'reference_statistical_fixture'
                ? 'lab-source lab-source--fixture'
                : 'lab-source lab-source--demo'
          }
        >
          {report.provenance === 'd1_observed'
            ? 'This view uses live observed experiment records. It is available locally and is not part of the public synthetic demonstration.'
            : report.provenance === 'reference_statistical_fixture'
              ? 'This view uses a labeled statistical fixture. It is not a live measurement.'
              : 'This view uses an isolated synthetic demo dataset, separate from live traffic.'}
        </p>
      ) : null}

      {search.view === 'planner' ? <PlannerView /> : null}

      {search.view !== 'planner' && report && !report.ok ? (
        <div className="lab-state" role="alert">
          <h2>Report unavailable</h2>
          <p>{report.message}</p>
          {search.source === 'demo' ? <p>{DEMO_UNAVAILABLE_FIXTURE_HINT}</p> : null}
          <p>Unavailable metrics are not displayed as zero.</p>
          {search.source === 'demo' ? (
            <p>
              <Link
                to="/reports/$version"
                params={{ version }}
                search={{
                  view: search.view,
                  source: 'fixture',
                  scenario: defaultReportScenario(),
                  page: 1,
                }}
                className="lab-btn"
              >
                Open reference fixture · positive
              </Link>
            </p>
          ) : null}
          <button className="lab-btn" type="button" onClick={() => void router.invalidate()}>
            Retry
          </button>
        </div>
      ) : null}

      {search.view === 'results' && report && report.ok ? (
        report.candidates === 0 && report.provenance !== 'reference_statistical_fixture' ? (
          <div className="lab-state">
            <h2>Empty dataset</h2>
            <p>
              This version currently has no assignment rows. That is observed emptiness,
              not a failed query. Load an isolated demo dataset or browse the local
              storefront to create records.
            </p>
          </div>
        ) : (
          <ResultsView report={report} />
        )
      ) : null}

      {search.view === 'quality' && report && report.ok ? (
        <QualityView
          report={report}
          version={version}
          page={search.page}
          source={search.source}
          scenario={search.source === 'd1' ? undefined : scenario}
          cutoff={search.cutoff}
        />
      ) : null}
    </div>
  )
}

function ReportErrorPage({ error }: { error: unknown }) {
  const router = useRouter()
  const message =
    error instanceof Error ? error.message : 'A network or server error occurred.'
  return (
    <div className="lab-shell">
      <div className="lab-state" role="alert">
        <h1>Reporting page failed</h1>
        <p>{message}</p>
        <p>Metrics are unavailable, not zero.</p>
        <button className="lab-btn" type="button" onClick={() => void router.invalidate()}>
          Retry
        </button>
      </div>
    </div>
  )
}
