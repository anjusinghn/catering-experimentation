import { describe, expect, it } from 'vitest'
import {
  generateVisitorId,
  issueAssignmentContextToken,
  signVisitorCookieValue,
  verifyAssignmentContextToken,
  verifyVisitorCookieValue,
} from '../../src/lib/experiment/visitor-identity'

const SECRET = 'visitor-unit-secret'

describe('visitor identity cookie', () => {
  it('round-trips a signed cookie', async () => {
    const visitorId = generateVisitorId()
    const issuedAtMs = Date.now()
    const value = await signVisitorCookieValue(SECRET, visitorId, issuedAtMs)
    const verified = await verifyVisitorCookieValue(SECRET, value)
    expect(verified).toEqual({
      visitorId,
      issuedAtMs,
    })
  })

  it('rejects tampered cookies', async () => {
    const visitorId = generateVisitorId()
    const value = await signVisitorCookieValue(SECRET, visitorId)
    const parts = value.split('.')
    parts[1] = 'vid_tampered'
    expect(await verifyVisitorCookieValue(SECRET, parts.join('.'))).toBeNull()
  })

  it('rejects malformed cookies', async () => {
    expect(await verifyVisitorCookieValue(SECRET, 'not-a-cookie')).toBeNull()
    expect(await verifyVisitorCookieValue(SECRET, '')).toBeNull()
    expect(await verifyVisitorCookieValue(SECRET, null)).toBeNull()
  })

  it('rejects cookies older than the signed max age', async () => {
    const visitorId = generateVisitorId()
    const issuedAtMs = Date.now() - 60 * 60 * 24 * 366 * 1000
    const value = await signVisitorCookieValue(SECRET, visitorId, issuedAtMs)
    expect(await verifyVisitorCookieValue(SECRET, value)).toBeNull()
  })

  it('rejects cookies signed with a different secret', async () => {
    const value = await signVisitorCookieValue(SECRET, generateVisitorId())
    expect(await verifyVisitorCookieValue('other-secret', value)).toBeNull()
  })

  it('issues and verifies assignment context tokens', async () => {
    const token = await issueAssignmentContextToken(SECRET, {
      visitor_id: 'vid_abc',
      assignment_id: 'asn_1',
      experiment_version_id: 1,
      decision: 'A',
      iat: 1000,
      exp: 9_999_999_999_999,
    })
    const payload = await verifyAssignmentContextToken(SECRET, token, 2000)
    expect(payload?.visitor_id).toBe('vid_abc')
    expect(payload?.decision).toBe('A')
  })

  it('rejects expired context tokens', async () => {
    const token = await issueAssignmentContextToken(SECRET, {
      visitor_id: 'vid_abc',
      assignment_id: 'asn_1',
      experiment_version_id: 1,
      decision: 'B',
      iat: 1000,
      exp: 2000,
    })
    expect(await verifyAssignmentContextToken(SECRET, token, 3000)).toBeNull()
  })
})
