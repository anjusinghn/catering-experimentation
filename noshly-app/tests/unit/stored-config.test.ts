import { describe, expect, it } from 'vitest'
import { parseConfigFromVersionRow } from '../../src/server/experiment/db'

describe('stored experiment config', () => {
  it('rejects a corrupted D1 snapshot', () => {
    expect(() =>
      parseConfigFromVersionRow({
        id: 1,
        experiment_id: 'catering-menu',
        version: 1,
        content_digest: 'abc',
        config_json: '{"experiment_id":"catering-menu"}',
        published_at: 1,
        schema_version: 1,
      }),
    ).toThrow('stored_config_invalid')
  })
})
