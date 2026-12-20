import type { ExperimentConfig } from '../../lib/experiment/config'
import {
  digestExactBytes,
  parseAndValidateConfigJson,
} from '../../lib/experiment/config'
import type { ActivePointer } from '../../lib/experiment/constants'
import {
  getExperimentVersion,
  insertExperimentVersion,
} from './db'
import {
  configKvKey,
  readActivePointer,
  readConfigFromKv,
  writeActivePointer,
  writeConfigToKv,
} from './kv'

/**
 * Publication state machine (KV and D1 are NOT a distributed transaction).
 *
 * States:
 *   validated → d1_snapshot → kv_bytes → verified → active_pointer
 *
 * Failure / recovery:
 * - Fail before D1: nothing written; retry from start.
 * - D1 inserted, KV missing: resume by writing KV with same exact bytes, then verify, then pointer.
 * - D1+KV present, digest match, pointer stale: update pointer only.
 * - D1 exists with DIFFERENT digest for same version: REJECT (immutable).
 * - Concurrent publishers: first D1 insert wins; second must see same digest or abort.
 */

export type PublishPhase =
  | 'validated'
  | 'd1_snapshot'
  | 'kv_bytes'
  | 'verified'
  | 'active_pointer'
  | 'already_published'
  | 'rejected'

export interface PublishResult {
  ok: boolean
  phase: PublishPhase
  digest: string
  experimentId: string
  version: number
  message: string
  d1VersionId?: number
}

export interface PublishDeps {
  db: D1Database
  kv: KVNamespace
  /** Exact file bytes as read from disk (not re-canonicalized for storage). */
  exactBytes: string
  nowMs?: number
  /** If true, set pointer status to paused instead of active. */
  pause?: boolean
  /** Skip updating the active pointer (publish bytes only). */
  skipActivate?: boolean
}

export async function publishExperimentConfig(
  deps: PublishDeps,
): Promise<PublishResult> {
  const nowMs = deps.nowMs ?? Date.now()
  const parsed = parseAndValidateConfigJson(deps.exactBytes)
  if (!parsed.ok) {
    return {
      ok: false,
      phase: 'rejected',
      digest: '',
      experimentId: '',
      version: 0,
      message: parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; '),
    }
  }

  const config: ExperimentConfig = parsed.config
  // Digest of exact published bytes (byte-identical to KV value).
  const digest = await digestExactBytes(deps.exactBytes)

  const existing = await getExperimentVersion(
    deps.db,
    config.experiment_id,
    config.version,
  )

  if (existing) {
    if (existing.content_digest !== digest || existing.config_json !== deps.exactBytes) {
      return {
        ok: false,
        phase: 'rejected',
        digest,
        experimentId: config.experiment_id,
        version: config.version,
        message:
          'Refusing overwrite: published version exists with different content',
        d1VersionId: existing.id,
      }
    }
    // Idempotent resume: ensure KV matches, then pointer.
  } else {
    const inserted = await insertExperimentVersion(deps.db, {
      experimentId: config.experiment_id,
      version: config.version,
      contentDigest: digest,
      configJson: deps.exactBytes,
      publishedAt: nowMs,
      schemaVersion: config.schema_version,
    })
    if (!inserted.inserted && inserted.row) {
      if (
        inserted.row.content_digest !== digest ||
        inserted.row.config_json !== deps.exactBytes
      ) {
        return {
          ok: false,
          phase: 'rejected',
          digest,
          experimentId: config.experiment_id,
          version: config.version,
          message:
            'Concurrent publish conflict: existing version has different content',
          d1VersionId: inserted.row.id,
        }
      }
    }
  }

  const versionRow =
    existing ??
    (await getExperimentVersion(deps.db, config.experiment_id, config.version))
  if (!versionRow) {
    return {
      ok: false,
      phase: 'd1_snapshot',
      digest,
      experimentId: config.experiment_id,
      version: config.version,
      message: 'D1 snapshot missing after insert',
    }
  }

  // KV write (separate system — may fail independently).
  const kvExisting = await readConfigFromKv(
    deps.kv,
    config.experiment_id,
    config.version,
  )
  if (kvExisting && kvExisting.rawText !== deps.exactBytes) {
    return {
      ok: false,
      phase: 'rejected',
      digest,
      experimentId: config.experiment_id,
      version: config.version,
      message: `KV key ${configKvKey(config.experiment_id, config.version)} has conflicting bytes`,
      d1VersionId: versionRow.id,
    }
  }
  if (!kvExisting || kvExisting.rawText !== deps.exactBytes) {
    await writeConfigToKv(
      deps.kv,
      config.experiment_id,
      config.version,
      deps.exactBytes,
    )
  }

  // Verify D1 ↔ KV consistency before activating.
  const kvAfter = await readConfigFromKv(
    deps.kv,
    config.experiment_id,
    config.version,
  )
  if (!kvAfter || kvAfter.rawText !== deps.exactBytes) {
    return {
      ok: false,
      phase: 'kv_bytes',
      digest,
      experimentId: config.experiment_id,
      version: config.version,
      message: 'KV verification failed after write; pointer not updated',
      d1VersionId: versionRow.id,
    }
  }
  const kvDigest = await digestExactBytes(kvAfter.rawText)
  if (kvDigest !== versionRow.content_digest) {
    return {
      ok: false,
      phase: 'verified',
      digest,
      experimentId: config.experiment_id,
      version: config.version,
      message: 'Digest mismatch between D1 and KV; pointer not updated',
      d1VersionId: versionRow.id,
    }
  }

  if (deps.skipActivate) {
    return {
      ok: true,
      phase: 'verified',
      digest,
      experimentId: config.experiment_id,
      version: config.version,
      message: 'Published to D1+KV; active pointer skipped',
      d1VersionId: versionRow.id,
    }
  }

  const pointer: ActivePointer = {
    experiment_id: config.experiment_id,
    version: config.version,
    status: deps.pause ? 'paused' : 'active',
    updated_at: nowMs,
  }
  await writeActivePointer(deps.kv, pointer)

  return {
    ok: true,
    phase: existing ? 'already_published' : 'active_pointer',
    digest,
    experimentId: config.experiment_id,
    version: config.version,
    message: existing
      ? 'Idempotent republish: D1+KV verified; pointer refreshed'
      : 'Published and activated',
    d1VersionId: versionRow.id,
  }
}

export interface CutoverResult {
  ok: boolean
  message: string
  digest: string
  unfinishedV1: number
  pointer: ActivePointer | null
  d1VersionId?: number
}

/**
 * Guarded pointer switch from paused catering-menu v1 to active v2.
 * Writes only the active pointer. Does not modify D1 rows, published
 * config bytes, secrets, or synthetic datasets.
 */
export async function cutoverPausedV1ToActiveV2(deps: {
  db: D1Database
  kv: KVNamespace
  v2ExactBytes: string
  nowMs?: number
}): Promise<CutoverResult> {
  const nowMs = deps.nowMs ?? Date.now()
  const parsed = parseAndValidateConfigJson(deps.v2ExactBytes)
  if (!parsed.ok) {
    return {
      ok: false,
      message: parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; '),
      digest: '',
      unfinishedV1: -1,
      pointer: null,
    }
  }
  if (
    parsed.config.experiment_id !== 'catering-menu' ||
    parsed.config.version !== 2 ||
    parsed.config.seed !== 'catering-menu-v2'
  ) {
    return {
      ok: false,
      message: 'Cutover requires the frozen catering-menu v2 configuration.',
      digest: '',
      unfinishedV1: -1,
      pointer: null,
    }
  }

  const digest = await digestExactBytes(deps.v2ExactBytes)
  const pointer = await readActivePointer(deps.kv)
  if (!pointer) {
    return {
      ok: false,
      message: 'Active pointer is missing. Refusing cutover.',
      digest,
      unfinishedV1: -1,
      pointer: null,
    }
  }
  if (pointer.experiment_id !== 'catering-menu') {
    return {
      ok: false,
      message: `Active pointer experiment is ${pointer.experiment_id}; refusing cutover.`,
      digest,
      unfinishedV1: -1,
      pointer,
    }
  }
  if (pointer.version === 2 && pointer.status === 'active') {
    return {
      ok: true,
      message: 'Pointer is already catering-menu v2 active.',
      digest,
      unfinishedV1: 0,
      pointer,
    }
  }
  if (pointer.version !== 1 || pointer.status !== 'paused') {
    return {
      ok: false,
      message: `Active pointer is version ${pointer.version} status ${pointer.status}; cutover requires paused catering-menu v1.`,
      digest,
      unfinishedV1: -1,
      pointer,
    }
  }

  const unfinished = await deps.db
    .prepare(
      `SELECT COUNT(*) AS n
       FROM inclusions i
       JOIN experiment_versions v ON v.id = i.experiment_version_id
       WHERE v.experiment_id = 'catering-menu'
         AND v.version = 1
         AND i.observation_deadline > ?`,
    )
    .bind(nowMs)
    .first<{ n: number }>()
  const unfinishedV1 = unfinished?.n ?? 0
  if (unfinishedV1 !== 0) {
    return {
      ok: false,
      message: `Refusing cutover: ${unfinishedV1} unfinished v1 inclusion(s) remain.`,
      digest,
      unfinishedV1,
      pointer,
    }
  }

  const v2Row = await getExperimentVersion(deps.db, 'catering-menu', 2)
  if (!v2Row) {
    return {
      ok: false,
      message: 'catering-menu v2 is not published in D1.',
      digest,
      unfinishedV1,
      pointer,
    }
  }
  if (v2Row.content_digest !== digest || v2Row.config_json !== deps.v2ExactBytes) {
    return {
      ok: false,
      message: 'Published D1 v2 bytes or digest do not match the local v2 configuration.',
      digest,
      unfinishedV1,
      pointer,
      d1VersionId: v2Row.id,
    }
  }

  const kvV2 = await readConfigFromKv(deps.kv, 'catering-menu', 2)
  if (!kvV2 || kvV2.rawText !== deps.v2ExactBytes) {
    return {
      ok: false,
      message: 'Published KV v2 bytes are missing or do not match the local v2 configuration.',
      digest,
      unfinishedV1,
      pointer,
      d1VersionId: v2Row.id,
    }
  }
  const kvDigest = await digestExactBytes(kvV2.rawText)
  if (kvDigest !== digest || kvDigest !== v2Row.content_digest) {
    return {
      ok: false,
      message: 'v2 digest mismatch between local file, D1, and KV.',
      digest,
      unfinishedV1,
      pointer,
      d1VersionId: v2Row.id,
    }
  }

  const next: ActivePointer = {
    experiment_id: 'catering-menu',
    version: 2,
    status: 'active',
    updated_at: nowMs,
    note: 'cutover from paused catering-menu v1',
  }
  await writeActivePointer(deps.kv, next)
  const verified = await readActivePointer(deps.kv)
  if (
    !verified ||
    verified.experiment_id !== 'catering-menu' ||
    verified.version !== 2 ||
    verified.status !== 'active'
  ) {
    return {
      ok: false,
      message:
        'Pointer write completed, but the follow-up read did not yet show active v2. Re-read KV before retrying.',
      digest,
      unfinishedV1,
      pointer: verified,
      d1VersionId: v2Row.id,
    }
  }

  return {
    ok: true,
    message: 'Cut over from paused catering-menu v1 to active v2.',
    digest,
    unfinishedV1,
    pointer: verified,
    d1VersionId: v2Row.id,
  }
}

export async function setEnrollmentStatus(
  kv: KVNamespace,
  experimentId: string,
  version: number,
  status: 'active' | 'paused',
  note?: string,
): Promise<ActivePointer> {
  const pointer: ActivePointer = {
    experiment_id: experimentId,
    version,
    status,
    updated_at: Date.now(),
    note,
  }
  await writeActivePointer(kv, pointer)
  return pointer
}
