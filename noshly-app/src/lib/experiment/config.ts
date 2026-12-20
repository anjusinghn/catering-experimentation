import {
  SUPPORTED_CANDIDATE_RULES,
  SUPPORTED_INCLUSION_RULES,
  SUPPORTED_SECTIONS,
} from './constants'

export interface ExperimentAllocation {
  A: number
  B: number
}

export interface ExperimentVariantDef {
  section: string
}

export interface ExperimentAnalysis {
  primary_metric: string
  outcome_window_days: number
  alpha: number
  target_power: number
  planning_baseline_usd: number
  planning_sd_usd: number
  target_effect_usd: number
  equivalence_margin_usd: number
  sample_target_per_arm: number
  stopping_rule: string
}

export interface ExperimentConfig {
  schema_version: number
  experiment_id: string
  version: number
  unit: string
  candidate_rule: string
  inclusion_rule: string
  traffic_fraction: number
  allocation: ExperimentAllocation
  hash_algorithm: string
  seed: string
  variants: {
    A: ExperimentVariantDef
    B: ExperimentVariantDef
  }
  analysis: ExperimentAnalysis
}

export type ConfigValidationError = { path: string; message: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function inUnitInterval(value: number): boolean {
  return value >= 0 && value <= 1
}

/**
 * Validate an experiment configuration object.
 * Does not mutate; returns structured errors for CLI and tests.
 */
export function validateExperimentConfig(
  raw: unknown,
): { ok: true; config: ExperimentConfig } | { ok: false; errors: ConfigValidationError[] } {
  const errors: ConfigValidationError[] = []

  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ path: '', message: 'Config must be a JSON object' }] }
  }

  if (raw.schema_version !== 1) {
    errors.push({ path: 'schema_version', message: 'Must be 1' })
  }
  if (typeof raw.experiment_id !== 'string' || raw.experiment_id.length === 0) {
    errors.push({ path: 'experiment_id', message: 'Non-empty string required' })
  } else if (/[\r\n]/.test(raw.experiment_id)) {
    errors.push({
      path: 'experiment_id',
      message: 'Must not contain newline characters',
    })
  }
  if (!Number.isInteger(raw.version) || (raw.version as number) < 1) {
    errors.push({ path: 'version', message: 'Positive integer required' })
  }
  if (raw.unit !== 'visitor') {
    errors.push({ path: 'unit', message: 'Must be "visitor"' })
  }
  if (
    typeof raw.candidate_rule !== 'string' ||
    !(SUPPORTED_CANDIDATE_RULES as readonly string[]).includes(raw.candidate_rule)
  ) {
    errors.push({
      path: 'candidate_rule',
      message: `Unsupported rule; expected one of ${SUPPORTED_CANDIDATE_RULES.join(', ')}`,
    })
  }
  if (
    typeof raw.inclusion_rule !== 'string' ||
    !(SUPPORTED_INCLUSION_RULES as readonly string[]).includes(raw.inclusion_rule)
  ) {
    errors.push({
      path: 'inclusion_rule',
      message: `Unsupported rule; expected one of ${SUPPORTED_INCLUSION_RULES.join(', ')}`,
    })
  }
  if (!isFiniteNumber(raw.traffic_fraction) || !inUnitInterval(raw.traffic_fraction)) {
    errors.push({ path: 'traffic_fraction', message: 'Must be a number in [0, 1]' })
  }
  if (raw.hash_algorithm !== 'hmac-sha256') {
    errors.push({ path: 'hash_algorithm', message: 'Must be "hmac-sha256"' })
  }
  if (typeof raw.seed !== 'string' || raw.seed.length === 0) {
    errors.push({ path: 'seed', message: 'Non-empty string required' })
  } else if (/[\r\n]/.test(raw.seed)) {
    errors.push({ path: 'seed', message: 'Must not contain newline characters' })
  }

  if (!isPlainObject(raw.allocation)) {
    errors.push({ path: 'allocation', message: 'Object with A and B required' })
  } else {
    const a = raw.allocation.A
    const b = raw.allocation.B
    if (!isFiniteNumber(a) || !inUnitInterval(a)) {
      errors.push({ path: 'allocation.A', message: 'Must be a number in [0, 1]' })
    }
    if (!isFiniteNumber(b) || !inUnitInterval(b)) {
      errors.push({ path: 'allocation.B', message: 'Must be a number in [0, 1]' })
    }
    if (isFiniteNumber(a) && isFiniteNumber(b)) {
      const sum = a + b
      if (Math.abs(sum - 1) > 1e-9) {
        errors.push({
          path: 'allocation',
          message: `A + B must equal 1 (got ${sum})`,
        })
      }
    }
  }

  if (!isPlainObject(raw.variants)) {
    errors.push({ path: 'variants', message: 'Object with A and B required' })
  } else {
    for (const arm of ['A', 'B'] as const) {
      const v = raw.variants[arm]
      if (!isPlainObject(v) || typeof v.section !== 'string') {
        errors.push({ path: `variants.${arm}.section`, message: 'String section id required' })
      } else if (!(SUPPORTED_SECTIONS as readonly string[]).includes(v.section)) {
        errors.push({
          path: `variants.${arm}.section`,
          message: `Unknown section "${v.section}"`,
        })
      }
    }
  }

  if (!isPlainObject(raw.analysis)) {
    errors.push({ path: 'analysis', message: 'Analysis object required' })
  } else {
    const a = raw.analysis
    if (a.primary_metric !== 'gross_bookings_usd_per_included_visitor') {
      errors.push({
        path: 'analysis.primary_metric',
        message: 'Must be gross_bookings_usd_per_included_visitor',
      })
    }
    if (!Number.isInteger(a.outcome_window_days) || (a.outcome_window_days as number) < 1) {
      errors.push({ path: 'analysis.outcome_window_days', message: 'Positive integer required' })
    }
    for (const key of [
      'alpha',
      'target_power',
      'planning_baseline_usd',
      'planning_sd_usd',
      'target_effect_usd',
      'equivalence_margin_usd',
    ] as const) {
      if (!isFiniteNumber(a[key])) {
        errors.push({ path: `analysis.${key}`, message: 'Finite number required' })
      }
    }
    if (!Number.isInteger(a.sample_target_per_arm) || (a.sample_target_per_arm as number) < 1) {
      errors.push({
        path: 'analysis.sample_target_per_arm',
        message: 'Positive integer required',
      })
    }
    if (a.stopping_rule !== 'fixed_sample_with_mature_outcomes') {
      errors.push({
        path: 'analysis.stopping_rule',
        message: 'Must be fixed_sample_with_mature_outcomes',
      })
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, config: raw as unknown as ExperimentConfig }
}

/** Stable JSON bytes for digest: parse then re-stringify with sorted keys. */
export function canonicalizeConfigJson(config: ExperimentConfig): string {
  return JSON.stringify(sortKeysDeep(config))
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (!isPlainObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) {
    out[key] = sortKeysDeep(value[key])
  }
  return out
}

/** SHA-256 hex digest of canonical config bytes (UTF-8). */
export async function digestConfigBytes(canonicalJson: string): Promise<string> {
  const data = new TextEncoder().encode(canonicalJson)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return bufferToHex(hash)
}

export async function digestConfig(config: ExperimentConfig): Promise<{
  canonicalJson: string
  digest: string
}> {
  const canonicalJson = canonicalizeConfigJson(config)
  const digest = await digestConfigBytes(canonicalJson)
  return { canonicalJson, digest }
}

/** Digest of exact published bytes (must match what was stored). */
export async function digestExactBytes(bytes: string): Promise<string> {
  return digestConfigBytes(bytes)
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let hex = ''
  for (const b of bytes) hex += b.toString(16).padStart(2, '0')
  return hex
}

export function parseAndValidateConfigJson(text: string): {
  ok: true
  config: ExperimentConfig
  rawText: string
} | {
  ok: false
  errors: ConfigValidationError[]
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, errors: [{ path: '', message: 'Invalid JSON' }] }
  }
  const result = validateExperimentConfig(parsed)
  if (!result.ok) return result
  return { ok: true, config: result.config, rawText: text }
}
