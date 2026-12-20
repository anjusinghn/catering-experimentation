/**
 * Isolated D1 demo datasets.
 *
 * Default: local Miniflare only.
 * Remote load requires --remote --i-understand-remote and a single --scenario.
 * Remote loads resume by default and do not wipe existing demo rows.
 * A remote wipe requires --replace --i-understand-replace.
 * Demo experiment IDs stay noshly-demo-* and are never pooled with catering-menu.
 *
 * npx tsx scripts/load-demo-dataset.mts
 * npx tsx scripts/load-demo-dataset.mts --scenario positive
 * npx tsx scripts/load-demo-dataset.mts --remote --i-understand-remote --scenario positive
 */
import { getPlatformProxy } from 'wrangler'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'
import { writeRemoteProxyConfig } from './remote-bindings.ts'
import { publishExperimentConfig } from '../src/server/experiment/publish.ts'
import {
  loadAllDemoScenarios,
  loadDemoScenario,
} from '../src/server/reports/load-demo.ts'
import type { FixtureScenario } from '../src/lib/reports/fixtures.ts'
import { FIXTURE_SCENARIOS } from '../src/lib/reports/fixtures.ts'

function arg(name: string) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function logProgress(message: string) {
  console.log(`[demo] ${message}`)
}

const remote = process.argv.includes('--remote')
const understood = process.argv.includes('--i-understand-remote')
const replace = process.argv.includes('--replace')
const understoodReplace = process.argv.includes('--i-understand-replace')
if (remote && !understood) {
  console.error(
    'Refusing remote demo load. Pass --remote --i-understand-remote --scenario <name>.',
  )
  process.exit(1)
}
if (remote && replace && !understoodReplace) {
  console.error(
    'Refusing remote demo wipe. Resume is the default. Pass --replace --i-understand-replace only after explicit approval.',
  )
  process.exit(1)
}

const scenario = arg('--scenario') as FixtureScenario | undefined
if (remote && !scenario) {
  console.error('Remote demo load requires --scenario so only a small labeled dataset is written.')
  process.exit(1)
}
if (scenario && !(scenario in FIXTURE_SCENARIOS)) {
  console.error(`Unknown scenario ${scenario}`)
  process.exit(1)
}

console.log(
  remote
    ? '[demo] Establishing remote D1/KV proxy connection...'
    : '[demo] Establishing local D1/KV proxy connection...',
)
const proxy = remote
  ? await getPlatformProxy({
      configPath: writeRemoteProxyConfig(),
      persist: false,
      remoteBindings: true,
    })
  : await getPlatformProxy({
      configPath: path.join(ROOT_DIR, 'wrangler.jsonc'),
      persist: { path: LOCAL_PERSIST },
      remoteBindings: false,
    })

try {
  const bindings = proxy.env as {
    DB: D1Database
    EXPERIMENT_KV: KVNamespace
    ASSIGNMENT_HMAC_SECRET?: string
    VISITOR_SIGNING_SECRET?: string
  }
  if (!bindings.ASSIGNMENT_HMAC_SECRET || !bindings.VISITOR_SIGNING_SECRET) {
    throw new Error(
      remote
        ? 'Remote demo load needs ASSIGNMENT_HMAC_SECRET and VISITOR_SIGNING_SECRET in the local Wrangler environment. Do not reuse those values as production Worker secrets if they are the local .dev.vars strings; production secrets stay on the Worker via wrangler secret put.'
        : 'Local demo load needs ASSIGNMENT_HMAC_SECRET and VISITOR_SIGNING_SECRET in .dev.vars.',
    )
  }
  const env = {
    DB: bindings.DB,
    EXPERIMENT_KV: bindings.EXPERIMENT_KV,
    ASSIGNMENT_HMAC_SECRET: bindings.ASSIGNMENT_HMAC_SECRET,
    VISITOR_SIGNING_SECRET: bindings.VISITOR_SIGNING_SECRET,
  }

  console.log(
    remote
      ? '[demo] Remote connection ready. Using local Wrangler secrets for isolated demo assignment hashing.'
      : '[demo] Local connection ready.',
  )

  if (remote) {
    const existing = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'experiment_versions'`,
    ).first<{ name: string }>()
    if (!existing) {
      throw new Error(
        'Remote D1 schema is missing. Apply migrations before loading a demo dataset.',
      )
    }
  } else {
    await ensureLocalSchema(env.DB)
    const v1 = readFileSync(
      path.join(ROOT_DIR, 'experiments', 'catering-menu', 'v1.json'),
      'utf8',
    )
      .replace(/^\uFEFF/, '')
      .replace(/\r\n/g, '\n')
    await publishExperimentConfig({
      db: env.DB,
      kv: env.EXPERIMENT_KV,
      exactBytes: v1,
    })
  }

  const mode = remote && !replace ? 'resume' : 'replace'
  console.log(`[demo] Load mode: ${mode}`)
  const results = scenario
    ? [await loadDemoScenario({ env, scenario, mode, onProgress: logProgress })]
    : await loadAllDemoScenarios(env, logProgress)

  console.log(JSON.stringify({ ok: true, remote, mode, results }, null, 2))
} finally {
  await proxy.dispose()
}
