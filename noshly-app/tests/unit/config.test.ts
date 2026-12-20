import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  canonicalizeConfigJson,
  digestConfig,
  digestExactBytes,
  parseAndValidateConfigJson,
  validateExperimentConfig,
} from '../../src/lib/experiment/config'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('experiment config validation', () => {
  it('accepts the shipped v1 configuration', async () => {
    const raw = await readFile(
      path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
      'utf8',
    )
    const parsed = parseAndValidateConfigJson(raw.replace(/\r\n/g, '\n'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.config.traffic_fraction).toBe(0.2)
    expect(parsed.config.allocation.A + parsed.config.allocation.B).toBe(1)
  })

  it('ships v2 with a new version identifier and the same frozen analysis plan', async () => {
    const v1Raw = await readFile(
      path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
      'utf8',
    )
    const v2Raw = await readFile(
      path.join(ROOT, 'experiments', 'catering-menu', 'v2.json'),
      'utf8',
    )
    const v1 = parseAndValidateConfigJson(v1Raw.replace(/\r\n/g, '\n'))
    const v2 = parseAndValidateConfigJson(v2Raw.replace(/\r\n/g, '\n'))
    expect(v1.ok).toBe(true)
    expect(v2.ok).toBe(true)
    if (!v1.ok || !v2.ok) return
    expect(v1.config.version).toBe(1)
    expect(v1.config.seed).toBe('catering-menu-v1')
    expect(v2.config.version).toBe(2)
    expect(v2.config.seed).toBe('catering-menu-v2')
    expect(v2.config.experiment_id).toBe(v1.config.experiment_id)
    expect(v2.config.traffic_fraction).toBe(v1.config.traffic_fraction)
    expect(v2.config.allocation).toEqual(v1.config.allocation)
    expect(v2.config.candidate_rule).toBe(v1.config.candidate_rule)
    expect(v2.config.inclusion_rule).toBe(v1.config.inclusion_rule)
    expect(v2.config.variants).toEqual(v1.config.variants)
    expect(v2.config.analysis).toEqual(v1.config.analysis)
    expect(v2Raw).not.toBe(v1Raw)
  })

  it('rejects allocation that does not sum to 1', () => {
    const result = validateExperimentConfig({
      schema_version: 1,
      experiment_id: 'catering-menu',
      version: 1,
      unit: 'visitor',
      candidate_rule: 'committed_storefront_navigation_v1',
      inclusion_rule: 'catering_available_before_treatment_v1',
      traffic_fraction: 0.2,
      allocation: { A: 0.6, B: 0.6 },
      hash_algorithm: 'hmac-sha256',
      seed: 'x',
      variants: {
        A: { section: 'regular-menu' },
        B: { section: 'regular-menu-with-catering-toggle' },
      },
      analysis: {
        primary_metric: 'gross_bookings_usd_per_included_visitor',
        outcome_window_days: 14,
        alpha: 0.05,
        target_power: 0.8,
        planning_baseline_usd: 10,
        planning_sd_usd: 30,
        target_effect_usd: 0.3,
        equivalence_margin_usd: 0.1,
        sample_target_per_arm: 157000,
        stopping_rule: 'fixed_sample_with_mature_outcomes',
      },
    })
    expect(result.ok).toBe(false)
  })

  it('rejects newline characters in hash inputs', () => {
    const base = {
      schema_version: 1,
      experiment_id: 'catering-menu',
      version: 1,
      unit: 'visitor',
      candidate_rule: 'committed_storefront_navigation_v1',
      inclusion_rule: 'catering_available_before_treatment_v1',
      traffic_fraction: 0.2,
      allocation: { A: 0.5, B: 0.5 },
      hash_algorithm: 'hmac-sha256',
      seed: 'catering-menu-v1\narm',
      variants: {
        A: { section: 'regular-menu' },
        B: { section: 'regular-menu-with-catering-toggle' },
      },
      analysis: {
        primary_metric: 'gross_bookings_usd_per_included_visitor',
        outcome_window_days: 14,
        alpha: 0.05,
        target_power: 0.8,
        planning_baseline_usd: 10,
        planning_sd_usd: 30,
        target_effect_usd: 0.3,
        equivalence_margin_usd: 0.1,
        sample_target_per_arm: 157000,
        stopping_rule: 'fixed_sample_with_mature_outcomes',
      },
    }
    expect(validateExperimentConfig(base).ok).toBe(false)
    expect(
      validateExperimentConfig({ ...base, seed: 'catering-menu-v1' }).ok,
    ).toBe(true)
  })

  it('rejects unknown section ids', () => {
    const base = {
      schema_version: 1,
      experiment_id: 'catering-menu',
      version: 1,
      unit: 'visitor',
      candidate_rule: 'committed_storefront_navigation_v1',
      inclusion_rule: 'catering_available_before_treatment_v1',
      traffic_fraction: 0.2,
      allocation: { A: 0.5, B: 0.5 },
      hash_algorithm: 'hmac-sha256',
      seed: 'x',
      variants: {
        A: { section: 'regular-menu' },
        B: { section: 'not-a-real-section' },
      },
      analysis: {
        primary_metric: 'gross_bookings_usd_per_included_visitor',
        outcome_window_days: 14,
        alpha: 0.05,
        target_power: 0.8,
        planning_baseline_usd: 10,
        planning_sd_usd: 30,
        target_effect_usd: 0.3,
        equivalence_margin_usd: 0.1,
        sample_target_per_arm: 157000,
        stopping_rule: 'fixed_sample_with_mature_outcomes',
      },
    }
    expect(validateExperimentConfig(base).ok).toBe(false)
  })

  it('produces a reproducible SHA-256 digest', async () => {
    const raw = await readFile(
      path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
      'utf8',
    )
    const parsed = parseAndValidateConfigJson(raw.replace(/\r\n/g, '\n'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const a = await digestConfig(parsed.config)
    const b = await digestConfig(parsed.config)
    expect(a.digest).toBe(b.digest)
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/)
    expect(canonicalizeConfigJson(parsed.config)).toBe(a.canonicalJson)
    const exact = await digestExactBytes(raw.replace(/\r\n/g, '\n'))
    expect(exact).toMatch(/^[0-9a-f]{64}$/)
  })
})
