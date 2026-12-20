export type IngestCounterName =
  | 'rejected_events'
  | 'duplicate_event_attempts'
  | 'duplicate_order_attempts'

/** Version 0 stores attempts that cannot be tied to a published experiment version. */
export const UNATTRIBUTED_COUNTER_VERSION_ID = 0

export type IngestCounterTotals = {
  rejectedEvents: number
  duplicateEventAttempts: number
  duplicateOrderAttempts: number
}

function emptyTotals(): IngestCounterTotals {
  return {
    rejectedEvents: 0,
    duplicateEventAttempts: 0,
    duplicateOrderAttempts: 0,
  }
}

function totalsFromRows(
  rows: Array<{ counter_name: string; n: number }> | undefined,
): IngestCounterTotals {
  const map = Object.fromEntries(
    (rows ?? []).map((row) => [row.counter_name, Number(row.n)]),
  )
  return {
    rejectedEvents: map.rejected_events ?? 0,
    duplicateEventAttempts: map.duplicate_event_attempts ?? 0,
    duplicateOrderAttempts: map.duplicate_order_attempts ?? 0,
  }
}

export async function incrementIngestCounter(
  db: D1Database,
  experimentVersionId: number | null,
  counterName: IngestCounterName,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO ingest_counters (experiment_version_id, counter_name, n)
         VALUES (?, ?, 1)
         ON CONFLICT(experiment_version_id, counter_name)
         DO UPDATE SET n = n + 1`,
      )
      .bind(experimentVersionId ?? UNATTRIBUTED_COUNTER_VERSION_ID, counterName)
      .run()
  } catch (err) {
    console.error('[ingest] counter_unavailable', counterName, err)
  }
}

async function readCounterRows(
  db: D1Database,
  experimentVersionId: number,
): Promise<Array<{ counter_name: string; n: number }> | null> {
  const rows = await db
    .prepare(
      `SELECT counter_name, n FROM ingest_counters
       WHERE experiment_version_id = ?`,
    )
    .bind(experimentVersionId)
    .all<{ counter_name: string; n: number }>()
  return rows.results ?? []
}

export async function readIngestCounters(
  db: D1Database,
  experimentVersionId: number,
): Promise<{
  attributed: IngestCounterTotals
  unattributed: IngestCounterTotals
} | null> {
  try {
    const attributedRows = await readCounterRows(db, experimentVersionId)
    const unattributedRows =
      experimentVersionId === UNATTRIBUTED_COUNTER_VERSION_ID
        ? []
        : await readCounterRows(db, UNATTRIBUTED_COUNTER_VERSION_ID)
    if (attributedRows == null || unattributedRows == null) return null
    return {
      attributed: totalsFromRows(attributedRows),
      unattributed:
        experimentVersionId === UNATTRIBUTED_COUNTER_VERSION_ID
          ? emptyTotals()
          : totalsFromRows(unattributedRows),
    }
  } catch {
    return null
  }
}
