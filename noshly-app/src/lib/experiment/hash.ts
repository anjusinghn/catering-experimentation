import { ALGORITHM_VERSION, type Decision } from './constants'
import type { ExperimentConfig } from './config'

/**
 * Deterministic assignment hashing (hmac-sha256-v1).
 *
 * Message encoding (unambiguous, domain-separated):
 *   `hmac-sha256-v1\n{domain}\n{visitor_id}\n{experiment_id}\n{version}\n{seed}`
 *
 * Domains: `rollout` | `arm`
 * Normalize: first 48 bits of HMAC-SHA256 digest / 2^48 → u ∈ [0, 1)
 */

export type HashDomain = 'rollout' | 'arm'

const TWO_POW_48 = 2 ** 48

export function buildHashMessage(input: {
  domain: HashDomain
  visitorId: string
  experimentId: string
  version: number
  seed: string
}): string {
  // Length-safe: fields cannot contain newlines in our validated IDs/seeds.
  // Algorithm version prefix freezes the encoding contract.
  return [
    ALGORITHM_VERSION,
    input.domain,
    input.visitorId,
    input.experimentId,
    String(input.version),
    input.seed,
  ].join('\n')
}

export async function hmacSha256(
  secret: string,
  message: string,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
}

/** First 48 bits as integer / 2^48 → [0, 1). Exact in JS Number. */
export function normalizeDigest48(digest: ArrayBuffer): number {
  const bytes = new Uint8Array(digest)
  // Big-endian first 6 bytes
  let h = 0
  for (let i = 0; i < 6; i++) {
    h = h * 256 + bytes[i]!
  }
  return h / TWO_POW_48
}

export async function computeUnitInterval(input: {
  secret: string
  domain: HashDomain
  visitorId: string
  experimentId: string
  version: number
  seed: string
}): Promise<{ u: number; digestHex: string }> {
  const message = buildHashMessage(input)
  const digest = await hmacSha256(input.secret, message)
  return {
    u: normalizeDigest48(digest),
    digestHex: bufferToHex(digest),
  }
}

export interface AssignmentHashes {
  uRollout: number
  uArm: number
  rolloutDigestHex: string
  armDigestHex: string
  decision: Decision
  algorithmVersion: typeof ALGORITHM_VERSION
}

/**
 * Decide A / B / OUT from config + visitor without persistence.
 */
export async function decideAssignment(input: {
  secret: string
  visitorId: string
  config: ExperimentConfig
}): Promise<AssignmentHashes> {
  const { secret, visitorId, config } = input
  const base = {
    secret,
    visitorId,
    experimentId: config.experiment_id,
    version: config.version,
    seed: config.seed,
  }

  const rollout = await computeUnitInterval({ ...base, domain: 'rollout' })
  const arm = await computeUnitInterval({ ...base, domain: 'arm' })

  let decision: Decision
  if (rollout.u >= config.traffic_fraction) {
    decision = 'OUT'
  } else if (arm.u < config.allocation.A) {
    decision = 'A'
  } else {
    decision = 'B'
  }

  return {
    uRollout: rollout.u,
    uArm: arm.u,
    rolloutDigestHex: rollout.digestHex,
    armDigestHex: arm.digestHex,
    decision,
    algorithmVersion: ALGORITHM_VERSION,
  }
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let hex = ''
  for (const b of bytes) hex += b.toString(16).padStart(2, '0')
  return hex
}
