import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPlatformProxy } from 'wrangler'
import { publishExperimentConfig } from '../../src/server/experiment/publish'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/**
 * Isolated persistence dir for tests — never remote.
 * Matches Vite/Miniflare layout (data lives under .../v3).
 */
export const TEST_PERSIST = path.join(ROOT, '.wrangler', 'state-test', 'v3')

export const TEST_SECRETS = {
  ASSIGNMENT_HMAC_SECRET: 'test-assignment-hmac-secret',
  VISITOR_SIGNING_SECRET: 'test-visitor-signing-secret',
}

/**
 * Apply migrations through the same D1 binding the test uses.
 * Avoids wrangler CLI vs getPlatformProxy persist-path mismatches.
 */
async function runSqlFile(db: D1Database, fileName: string): Promise<void> {
  const sql = await readFile(path.join(ROOT, 'migrations', fileName), 'utf8')
  const withoutComments = sql
    .split('\n')
    .map((line) => (line.trim().startsWith('--') ? '' : line))
    .join('\n')
  const statements = withoutComments
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  for (const statement of statements) {
    await db.prepare(statement).run()
  }
}

export async function applyMigrations(db: D1Database): Promise<void> {
  await runSqlFile(db, '0001_init.sql')
  await runSqlFile(db, '0002_order_lines_and_payload.sql')
  await runSqlFile(db, '0003_ingest_counters.sql')
}

export async function withLocalPlatform<T>(
  fn: (env: {
    DB: D1Database
    EXPERIMENT_KV: KVNamespace
    ASSIGNMENT_HMAC_SECRET: string
    VISITOR_SIGNING_SECRET: string
  }) => Promise<T>,
  options: { migrate?: boolean } = { migrate: true },
): Promise<T> {
  const proxy = await getPlatformProxy({
    configPath: path.join(ROOT, 'wrangler.jsonc'),
    persist: { path: TEST_PERSIST },
    remoteBindings: false,
  })
  try {
    const env = {
      DB: (proxy.env as { DB: D1Database }).DB,
      EXPERIMENT_KV: (proxy.env as { EXPERIMENT_KV: KVNamespace }).EXPERIMENT_KV,
      ...TEST_SECRETS,
    }
    if (options.migrate !== false) {
      await applyMigrations(env.DB)
    }
    return await fn(env)
  } finally {
    await proxy.dispose()
  }
}

export async function loadV1Bytes(): Promise<string> {
  const raw = await readFile(
    path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
    'utf8',
  )
  return raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
}

export async function loadV2Bytes(): Promise<string> {
  const raw = await readFile(
    path.join(ROOT, 'experiments', 'catering-menu', 'v2.json'),
    'utf8',
  )
  return raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
}

export async function publishV1Local(env: {
  DB: D1Database
  EXPERIMENT_KV: KVNamespace
}) {
  const exactBytes = await loadV1Bytes()
  return publishExperimentConfig({
    db: env.DB,
    kv: env.EXPERIMENT_KV,
    exactBytes,
  })
}

export async function publishV2Local(
  env: {
    DB: D1Database
    EXPERIMENT_KV: KVNamespace
  },
  options: { skipActivate?: boolean } = {},
) {
  const exactBytes = await loadV2Bytes()
  return publishExperimentConfig({
    db: env.DB,
    kv: env.EXPERIMENT_KV,
    exactBytes,
    skipActivate: options.skipActivate,
  })
}
