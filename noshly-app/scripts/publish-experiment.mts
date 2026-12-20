/**
 * Local-first experiment publisher.
 *
 * Default target: LOCAL Miniflare state (.wrangler/state).
 * Remote publish requires --remote AND --i-understand-remote, and real
 * D1/KV IDs in wrangler.jsonc. This script does not create resources.
 *
 * Usage (PowerShell, from noshly-app/):
 *   npx tsx scripts/publish-experiment.mts
 *   npx tsx scripts/publish-experiment.mts --config experiments/catering-menu/v1.json
 *   npx tsx scripts/publish-experiment.mts --config experiments/catering-menu/v2.json --skip-activate
 *   npx tsx scripts/publish-experiment.mts --pause
 *   npx tsx scripts/publish-experiment.mts --activate
 *   npx tsx scripts/publish-experiment.mts --cutover-to-v2 --i-understand-cutover
 *   npx tsx scripts/publish-experiment.mts --remote --i-understand-remote
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getPlatformProxy } from 'wrangler'
import {
  cutoverPausedV1ToActiveV2,
  publishExperimentConfig,
  setEnrollmentStatus,
} from '../src/server/experiment/publish.ts'
import { readActivePointer } from '../src/server/experiment/kv.ts'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'
import { writeRemoteProxyConfig } from './remote-bindings.ts'

const ROOT = ROOT_DIR
const PERSIST = LOCAL_PERSIST

function parseArgs(argv: string[]) {
  const args = {
    config: path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
    remote: false,
    iUnderstandRemote: false,
    pause: false,
    activate: false,
    skipActivate: false,
    cutoverToV2: false,
    iUnderstandCutover: false,
    version: null as number | null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--config') args.config = path.resolve(argv[++i]!)
    else if (a === '--remote') args.remote = true
    else if (a === '--i-understand-remote') args.iUnderstandRemote = true
    else if (a === '--pause') args.pause = true
    else if (a === '--activate') args.activate = true
    else if (a === '--skip-activate') args.skipActivate = true
    else if (a === '--cutover-to-v2') args.cutoverToV2 = true
    else if (a === '--i-understand-cutover') args.iUnderstandCutover = true
    else if (a === '--version') args.version = Number(argv[++i])
  }
  return args
}

async function assertRemoteSchema(db: D1Database) {
  const existing = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'experiment_versions'`,
    )
    .first<{ name: string }>()
  if (!existing) {
    throw new Error(
      'Remote D1 schema is missing. Apply migrations with wrangler d1 migrations apply noshly-experiment --remote first.',
    )
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.remote && !args.iUnderstandRemote) {
    console.error(
      'Refusing remote publish. Pass --remote --i-understand-remote after resources exist.',
    )
    process.exit(1)
  }

  const exactBytes = await readFile(args.config, 'utf8')
  const normalized = exactBytes.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')

  const proxy = args.remote
    ? await getPlatformProxy({
        configPath: writeRemoteProxyConfig(),
        persist: false,
        remoteBindings: true,
      })
    : await getPlatformProxy({
        configPath: path.join(ROOT, 'wrangler.jsonc'),
        persist: { path: PERSIST },
        remoteBindings: false,
      })

  try {
    const env = proxy.env as {
      DB: D1Database
      EXPERIMENT_KV: KVNamespace
    }
    if (args.remote) await assertRemoteSchema(env.DB)
    else await ensureLocalSchema(env.DB)

    if (args.cutoverToV2) {
      if (!args.iUnderstandCutover) {
        throw new Error(
          'Refusing cutover. Pass --cutover-to-v2 --i-understand-cutover after v2 is published, v1 is paused, and unfinished v1 inclusions are 0.',
        )
      }
      const v2Path = path.join(ROOT, 'experiments', 'catering-menu', 'v2.json')
      const v2Bytes = (await readFile(v2Path, 'utf8'))
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
      const result = await cutoverPausedV1ToActiveV2({
        db: env.DB,
        kv: env.EXPERIMENT_KV,
        v2ExactBytes: v2Bytes,
      })
      console.log(JSON.stringify(result, null, 2))
      if (!result.ok) process.exit(1)
      return
    }

    if (args.pause || args.activate) {
      const status = args.pause ? 'paused' : 'active'
      const current = await readActivePointer(env.EXPERIMENT_KV)
      const version = args.version ?? current?.version
      if (!version || !Number.isInteger(version) || version < 1) {
        throw new Error(
          'Pause/activate needs --version or an existing active pointer. Refusing to assume version 1.',
        )
      }
      if (current && args.version && current.version !== args.version) {
        throw new Error(
          `Active pointer is version ${current.version}; refusing to rewrite it to version ${args.version} via --pause/--activate.`,
        )
      }
      const pointer = await setEnrollmentStatus(
        env.EXPERIMENT_KV,
        'catering-menu',
        version,
        status,
      )
      console.log(JSON.stringify({ ok: true, action: status, pointer }, null, 2))
      return
    }

    const result = await publishExperimentConfig({
      db: env.DB,
      kv: env.EXPERIMENT_KV,
      exactBytes: normalized,
      pause: false,
      skipActivate: args.skipActivate,
    })
    console.log(JSON.stringify(result, null, 2))
    if (!result.ok) process.exit(1)
  } finally {
    await proxy.dispose()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
