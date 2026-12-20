import {
  ACTIVE_POINTER_KV_KEY,
  CONFIG_KV_KEY_V1,
  type ActivePointer,
} from '../../lib/experiment/constants'
import type { ExperimentConfig } from '../../lib/experiment/config'
import {
  parseAndValidateConfigJson,
} from '../../lib/experiment/config'

export function configKvKey(experimentId: string, version: number): string {
  if (experimentId === 'catering-menu' && version === 1) return CONFIG_KV_KEY_V1
  return `experiments/${experimentId}/v${version}`
}

export function activePointerKey(experimentId: string): string {
  if (experimentId === 'catering-menu') return ACTIVE_POINTER_KV_KEY
  return `experiments/${experimentId}/active`
}

export async function readActivePointer(
  kv: KVNamespace,
  experimentId: string = 'catering-menu',
): Promise<ActivePointer | null> {
  const raw = await kv.get(activePointerKey(experimentId), 'text')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as ActivePointer
    if (
      typeof parsed.experiment_id !== 'string' ||
      !Number.isInteger(parsed.version) ||
      (parsed.status !== 'active' && parsed.status !== 'paused')
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export async function writeActivePointer(
  kv: KVNamespace,
  pointer: ActivePointer,
): Promise<void> {
  await kv.put(activePointerKey(pointer.experiment_id), JSON.stringify(pointer))
}

export async function readConfigFromKv(
  kv: KVNamespace,
  experimentId: string,
  version: number,
): Promise<{ rawText: string; config: ExperimentConfig } | null> {
  const rawText = await kv.get(configKvKey(experimentId, version), 'text')
  if (!rawText) return null
  const parsed = parseAndValidateConfigJson(rawText)
  if (!parsed.ok) return null
  return { rawText, config: parsed.config }
}

export async function writeConfigToKv(
  kv: KVNamespace,
  experimentId: string,
  version: number,
  exactBytes: string,
): Promise<void> {
  await kv.put(configKvKey(experimentId, version), exactBytes)
}
