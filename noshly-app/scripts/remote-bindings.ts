/**
 * Temporary Wrangler config that points D1/KV at remote resources.
 * Never write `"remote": true` into the committed wrangler.jsonc — that would
 * make local Vite/dev sessions talk to production.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT_DIR } from './local-db.ts'

export const PLACEHOLDER_D1_ID = '00000000-0000-4000-8000-000000000001'
export const PLACEHOLDER_KV_ID = '00000000-0000-4000-8000-000000000002'

type WranglerConfig = {
  d1_databases?: Array<{ database_id?: string; remote?: boolean }>
  kv_namespaces?: Array<{ id?: string; remote?: boolean }>
}

function stripJsonc(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

export function readWranglerConfig(): WranglerConfig {
  const raw = readFileSync(path.join(ROOT_DIR, 'wrangler.jsonc'), 'utf8')
  return JSON.parse(stripJsonc(raw)) as WranglerConfig
}

export function assertProductionResourceIds(config: WranglerConfig = readWranglerConfig()) {
  const d1 = config.d1_databases?.[0]?.database_id
  const kv = config.kv_namespaces?.[0]?.id
  if (!d1 || d1 === PLACEHOLDER_D1_ID) {
    throw new Error(
      'Replace the local placeholder D1 database_id in wrangler.jsonc with the real remote ID first.',
    )
  }
  if (!kv || kv === PLACEHOLDER_KV_ID) {
    throw new Error(
      'Replace the local placeholder KV id in wrangler.jsonc with the real remote ID first.',
    )
  }
  return { d1, kv }
}

export function writeRemoteProxyConfig(): string {
  const config = readWranglerConfig()
  assertProductionResourceIds(config)
  for (const db of config.d1_databases ?? []) db.remote = true
  for (const kv of config.kv_namespaces ?? []) kv.remote = true
  mkdirSync(ROOT_DIR, { recursive: true })
  // Keep the temp config beside wrangler.jsonc so Wrangler still loads .dev.vars.
  const out = path.join(ROOT_DIR, 'wrangler.remote-proxy.json')
  writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return out
}
