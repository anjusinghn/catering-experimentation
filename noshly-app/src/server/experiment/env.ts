import { env as workerEnv } from 'cloudflare:workers'

export type NoshlyEnv = {
  DB: D1Database
  EXPERIMENT_KV: KVNamespace
  ASSIGNMENT_HMAC_SECRET: string
  VISITOR_SIGNING_SECRET: string
}

/** Access Worker bindings. Throws if a required binding/secret is missing. */
export function getExperimentEnv(): NoshlyEnv {
  const env = workerEnv as unknown as Partial<NoshlyEnv>
  if (!env.DB) throw new Error('Missing D1 binding DB')
  if (!env.EXPERIMENT_KV) throw new Error('Missing KV binding EXPERIMENT_KV')
  if (!env.ASSIGNMENT_HMAC_SECRET) {
    throw new Error('Missing secret ASSIGNMENT_HMAC_SECRET')
  }
  if (!env.VISITOR_SIGNING_SECRET) {
    throw new Error('Missing secret VISITOR_SIGNING_SECRET')
  }
  return env as NoshlyEnv
}

export function tryGetExperimentEnv(): NoshlyEnv | null {
  try {
    return getExperimentEnv()
  } catch {
    return null
  }
}
