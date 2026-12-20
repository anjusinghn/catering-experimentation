import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function execSqlFile(db: D1Database, fileName: string): Promise<void> {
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
    try {
      await db.prepare(statement).run()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (/duplicate column name/i.test(message)) continue
      if (/already exists/i.test(message)) continue
      throw err
    }
  }
}

/** Apply migrations through a live D1 binding (same DB the proxy / Vite use). */
export async function ensureLocalSchema(db: D1Database): Promise<void> {
  const existing = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'experiment_versions'`,
    )
    .first<{ name: string }>()
  if (!existing) {
    await execSqlFile(db, '0001_init.sql')
  }

  const cols = await db.prepare(`PRAGMA table_info(orders)`).all<{ name: string }>()
  const names = new Set((cols.results ?? []).map((c) => c.name))
  if (!names.has('lines_json')) {
    await execSqlFile(db, '0002_order_lines_and_payload.sql')
  }
}

/**
 * Vite Cloudflare plugin persists under `.wrangler/state/v3`.
 * getPlatformProxy must use the same directory or publish/inspect miss Vite data.
 */
export const LOCAL_PERSIST = path.join(ROOT, '.wrangler', 'state', 'v3')
export const ROOT_DIR = ROOT

/** Persist root for `wrangler --persist-to` (Wrangler appends `v3` itself). */
export const WRANGLER_PERSIST_TO = path.join(ROOT, '.wrangler', 'state')
