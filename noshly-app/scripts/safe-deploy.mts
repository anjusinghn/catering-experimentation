/**
 * Fail-safe production build and optional deploy.
 *
 * Default: build, remove copied local secret files from dist/, then scan.
 * Deploy only with --deploy --i-understand-deploy after the scan passes.
 * Does not print secret values.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { ROOT_DIR } from './local-db.ts'

const forbiddenNames = new Set([
  '.dev.vars',
  '.dev.vars.local',
  '.env',
  '.env.local',
  '.env.production',
])

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: true,
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function removeCopiedSecrets(dir: string, removed: string[]): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      removeCopiedSecrets(full, removed)
      continue
    }
    if (
      forbiddenNames.has(entry) ||
      entry.startsWith('.env') ||
      entry.startsWith('.dev.vars')
    ) {
      rmSync(full, { force: true })
      removed.push(path.relative(ROOT_DIR, full))
    }
  }
}

function remainingSecretFiles(dir: string, hits: string[]): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      remainingSecretFiles(full, hits)
      continue
    }
    if (
      forbiddenNames.has(entry) ||
      entry.startsWith('.env') ||
      entry.startsWith('.dev.vars')
    ) {
      hits.push(path.relative(ROOT_DIR, full))
    }
  }
}

const args = new Set(process.argv.slice(2))
const wantsDeploy = args.has('--deploy')
const understandsDeploy = args.has('--i-understand-deploy')

run('npm', ['run', 'build'])

const removed: string[] = []
removeCopiedSecrets(path.join(ROOT_DIR, 'dist'), removed)
if (removed.length) {
  console.log(
    JSON.stringify(
      {
        ok: true,
        removedCopiedSecretFiles: removed,
        note: 'Removed Vite copies of local secret files from dist/. Values were not printed.',
      },
      null,
      2,
    ),
  )
}

const leftover: string[] = []
remainingSecretFiles(path.join(ROOT_DIR, 'dist'), leftover)
if (leftover.length) {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: 'copied_secret_files_remain',
        hits: leftover,
      },
      null,
      2,
    ),
  )
  process.exit(1)
}

run('npm', ['run', 'predeploy:scan'])

if (!wantsDeploy) {
  console.log(
    JSON.stringify(
      {
        ok: true,
        deployed: false,
        message:
          'Build, secret-file removal, and predeploy scan passed. Worker was not deployed.',
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

if (!understandsDeploy) {
  console.error(
    'Refusing deploy. Re-run with --deploy --i-understand-deploy after explicit approval.',
  )
  process.exit(1)
}

run('npx', ['wrangler', 'deploy'])
