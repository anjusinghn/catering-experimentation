/**
 * Create a reproducible test visitor cookie for a chosen arm outcome.
 * Searches synthetic visitor ids until decideAssignment matches the target.
 *
 * Usage:
 *   npx tsx scripts/make-test-identity.mts --decision A
 *   npx tsx scripts/make-test-identity.mts --decision OUT --secret <hmac>
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAndValidateConfigJson } from '../src/lib/experiment/config.ts'
import { decideAssignment } from '../src/lib/experiment/hash.ts'
import {
  generateVisitorId,
  signVisitorCookieValue,
} from '../src/lib/experiment/visitor-identity.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

async function main() {
  const argv = process.argv.slice(2)
  const decisionIdx = argv.indexOf('--decision')
  const secretIdx = argv.indexOf('--secret')
  const target = (decisionIdx >= 0 ? argv[decisionIdx + 1] : 'A') as
    | 'A'
    | 'B'
    | 'OUT'
  const secret =
    (secretIdx >= 0 ? argv[secretIdx + 1] : undefined) ??
    'local-dev-assignment-hmac-secret-not-for-production'
  const visitorSecret =
    'local-dev-visitor-signing-secret-not-for-production'

  const raw = await readFile(
    path.join(ROOT, 'experiments', 'catering-menu', 'v1.json'),
    'utf8',
  )
  const parsed = parseAndValidateConfigJson(raw.replace(/\r\n/g, '\n'))
  if (!parsed.ok) throw new Error('Invalid config')

  for (let i = 0; i < 500_000; i++) {
    const visitorId = generateVisitorId()
    const result = await decideAssignment({
      secret,
      visitorId,
      config: parsed.config,
    })
    if (result.decision === target) {
      const cookie = await signVisitorCookieValue(visitorSecret, visitorId)
      console.log(
        JSON.stringify(
          {
            visitorId,
            decision: result.decision,
            u_rollout: result.uRollout,
            u_arm: result.uArm,
            cookie,
          },
          null,
          2,
        ),
      )
      return
    }
  }
  throw new Error(`Could not find identity for ${target}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
