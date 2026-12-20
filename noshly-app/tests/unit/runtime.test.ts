import { describe, expect, it } from 'vitest'
import { isDevelopmentRuntime } from '../../src/lib/runtime'

describe('development runtime detection', () => {
  it('treats the Vitest/Vite environment as development', () => {
    expect(isDevelopmentRuntime()).toBe(true)
  })
})

