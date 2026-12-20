const STATUS_LABELS: Record<string, string> = {
  interim_exploratory: 'Interim analysis',
  final_eligible: 'Sample target reached',
  unavailable: 'Unavailable',
  planning: 'Planning',
  insufficient_data: 'Insufficient data',
  ok: 'Available',
  mismatch: 'Mismatch',
  pass: 'Pass',
  fail: 'Fail',
}

const SOURCE_LABELS: Record<string, string> = {
  d1: 'Live observed data',
  demo: 'Isolated synthetic demo',
  fixture: 'Reference statistical fixture',
}

const PROVENANCE_LABELS: Record<string, string> = {
  d1_observed: 'Live observed data',
  d1_demo_scenario: 'Isolated synthetic demo',
  reference_statistical_fixture: 'Reference statistical fixture',
}

const FLAG_LABELS: Record<string, string> = {
  bucketing_srm_mismatch: 'Assignment split looks uneven',
  inclusion_srm_mismatch: 'Inclusion split looks uneven',
  lifecycle_bucket_mismatch: 'Assignment rows and bucket events do not match',
  lifecycle_inclusion_mismatch: 'Inclusion rows and include events do not match',
  treatment_dependent_inclusion: 'Inclusion appears to depend on treatment',
  asymmetric_missing_render_acks: 'Missing render acknowledgments differ by arm',
}

const EVENT_LABELS: Record<string, string> = {
  eligible_inclusion: 'Eligible inclusion',
  experiment_bucketed: 'Experiment bucketed',
  experiment_included: 'Experiment included',
  section_rendered: 'Section rendered',
  menu_viewed: 'Menu viewed',
  catering_selected: 'Catering selected',
  add_to_cart: 'Added to cart',
  checkout_started: 'Checkout started',
  order_confirmation_viewed: 'Order confirmation viewed',
}

const METHOD_LABELS: Record<string, string> = {
  chi_square: 'Chi-square',
  fisher_exact: 'Fisher exact',
  normal_approximation: 'Normal approximation',
}

export function humanizeToken(value: string | null | undefined): string {
  if (!value) return 'Unavailable'
  if (STATUS_LABELS[value]) return STATUS_LABELS[value]
  if (FLAG_LABELS[value]) return FLAG_LABELS[value]
  if (EVENT_LABELS[value]) return EVENT_LABELS[value]
  if (METHOD_LABELS[value]) return METHOD_LABELS[value]
  if (SOURCE_LABELS[value]) return SOURCE_LABELS[value]
  if (PROVENANCE_LABELS[value]) return PROVENANCE_LABELS[value]
  return value
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function analysisStatusLabel(value: string | null | undefined): string {
  return humanizeToken(value)
}

export function reportSourceLabel(value: string | null | undefined): string {
  if (!value) return 'Unavailable'
  return SOURCE_LABELS[value] ?? humanizeToken(value)
}

export function provenanceLabel(value: string | null | undefined): string {
  if (!value) return 'Unavailable'
  return PROVENANCE_LABELS[value] ?? humanizeToken(value)
}

export function flagListLabel(values: string[]): string {
  return values.map((value) => humanizeToken(value)).join(', ')
}

export function eventNameLabel(value: string): string {
  return EVENT_LABELS[value] ?? humanizeToken(value)
}

export function scenarioLabel(value: string): string {
  return humanizeToken(value)
}
