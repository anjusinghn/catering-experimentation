/**
 * Development detection that works in Vite, Vitest, tsx scripts, and production.
 *
 * Vite and Vitest define import.meta.env.DEV. Standalone tsx scripts do not.
 * Production Worker bundles must never take the local-script path: missing Vite
 * env in a Worker fails closed.
 */

function readViteDevFlag(): boolean | null {
  const env = (import.meta as ImportMeta & { env?: { DEV?: unknown } }).env
  if (env && typeof env.DEV === 'boolean') return env.DEV
  return null
}

function isCloudflareWorkerRuntime(): boolean {
  const runtime = globalThis as {
    WebSocketPair?: unknown
    navigator?: { userAgent?: string }
  }
  if (typeof runtime.WebSocketPair === 'function') return true
  return (
    typeof navigator !== 'undefined' &&
    navigator.userAgent === 'Cloudflare-Workers'
  )
}

export function isDevelopmentRuntime(): boolean {
  const viteDev = readViteDevFlag()
  if (viteDev !== null) return viteDev
  if (isCloudflareWorkerRuntime()) return false
  return typeof process !== 'undefined' && typeof process.versions?.node === 'string'
}
