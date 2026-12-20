/**
 * Local-only booking adjustment fixture (not a public admin API).
 *
 * Usage:
 *   npx tsx scripts/simulate-adjustment.mts --order <id> --visitor <vid> --delta -499 --reason cancel_full
 */
import path from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { applyBookingAdjustment } from '../src/server/orders/adjust.ts'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'
import type { NoshlyEnv } from '../src/server/experiment/env.ts'

function arg(name: string) {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

async function main() {
  const orderId = arg('--order')
  const visitorId = arg('--visitor')
  const delta = Number(arg('--delta'))
  const reason = (arg('--reason') ?? 'cancel_partial') as
    | 'cancel_full'
    | 'cancel_partial'
    | 'correction'
  const key = arg('--key') ?? `adj-${crypto.randomUUID()}`

  if (!orderId || !visitorId || !Number.isInteger(delta)) {
    console.error(
      'Usage: --order <id> --visitor <vid> --delta <-cents> [--reason cancel_full|cancel_partial|correction]',
    )
    process.exit(1)
  }

  const proxy = await getPlatformProxy({
    configPath: path.join(ROOT_DIR, 'wrangler.jsonc'),
    persist: { path: LOCAL_PERSIST },
  })
  try {
    const env = {
      DB: (proxy.env as { DB: D1Database }).DB,
      EXPERIMENT_KV: (proxy.env as { EXPERIMENT_KV: KVNamespace }).EXPERIMENT_KV,
      ASSIGNMENT_HMAC_SECRET: 'local-dev-assignment-hmac-secret-not-for-production',
      VISITOR_SIGNING_SECRET: 'local-dev-visitor-signing-secret-not-for-production',
    } satisfies NoshlyEnv
    await ensureLocalSchema(env.DB)
    const result = await applyBookingAdjustment(
      {
        order_id: orderId,
        visitor_id: visitorId,
        delta_cents: delta,
        reason,
        idempotency_key: key,
      },
      env,
    )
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
