import {
  VISITOR_COOKIE_MAX_AGE_SECONDS,
  VISITOR_COOKIE_NAME,
  VISITOR_COOKIE_PATH,
} from './constants'

/**
 * Signed first-party visitor identity cookie.
 *
 * Wire format (HttpOnly cookie value):
 *   v1.{visitorId}.{issuedAtMs}.{sigHex}
 *
 * where sigHex = hex(HMAC-SHA256(VISITOR_SIGNING_SECRET, "noshly_visitor_v1\nv1\n{visitorId}\n{issuedAtMs}"))
 *
 * Context token issued server-side for event attribution:
 *   noshly_ctx_v1.{base64url(payloadJson)}.{sigHex}
 * payloadJson = {"v":1,"visitor_id","assignment_id","experiment_version_id","decision","iat","exp"}
 */

export const VISITOR_ID_PREFIX = 'vid_'
const COOKIE_VERSION = 'v1'
const CONTEXT_TOKEN_PREFIX = 'noshly_ctx_v1'

export interface VerifiedVisitor {
  visitorId: string
  issuedAtMs: number
}

export interface AssignmentContextPayload {
  v: 1
  visitor_id: string
  assignment_id: string
  experiment_version_id: number
  decision: 'A' | 'B' | 'OUT'
  iat: number
  exp: number
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let hex = ''
  for (const b of bytes) hex += b.toString(16).padStart(2, '0')
  return hex
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i)! ^ b.charCodeAt(i)!
  }
  return diff === 0
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  )
  return bufferToHex(sig)
}

export function generateVisitorId(): string {
  return `${VISITOR_ID_PREFIX}${crypto.randomUUID().replace(/-/g, '')}`
}

export function visitorCookieSigningMessage(
  visitorId: string,
  issuedAtMs: number,
): string {
  return `${VISITOR_COOKIE_NAME}\n${COOKIE_VERSION}\n${visitorId}\n${issuedAtMs}`
}

export async function signVisitorCookieValue(
  secret: string,
  visitorId: string,
  issuedAtMs: number = Date.now(),
): Promise<string> {
  const sig = await hmacHex(
    secret,
    visitorCookieSigningMessage(visitorId, issuedAtMs),
  )
  return `${COOKIE_VERSION}.${visitorId}.${issuedAtMs}.${sig}`
}

export async function verifyVisitorCookieValue(
  secret: string,
  raw: string | undefined | null,
): Promise<VerifiedVisitor | null> {
  if (!raw) return null
  const parts = raw.split('.')
  if (parts.length !== 4) return null
  const [version, visitorId, issuedAtStr, sig] = parts
  if (version !== COOKIE_VERSION) return null
  if (!visitorId || !visitorId.startsWith(VISITOR_ID_PREFIX)) return null
  if (!/^[a-zA-Z0-9_]+$/.test(visitorId)) return null
  const issuedAtMs = Number(issuedAtStr)
  if (!Number.isFinite(issuedAtMs) || issuedAtMs <= 0) return null
  if (!sig || !/^[0-9a-f]+$/i.test(sig)) return null

  const expected = await hmacHex(
    secret,
    visitorCookieSigningMessage(visitorId, issuedAtMs),
  )
  if (!timingSafeEqualHex(expected.toLowerCase(), sig.toLowerCase())) {
    return null
  }
  const nowMs = Date.now()
  const maxAgeMs = VISITOR_COOKIE_MAX_AGE_SECONDS * 1000
  if (issuedAtMs > nowMs + 60_000) return null
  if (nowMs - issuedAtMs > maxAgeMs) return null
  return { visitorId, issuedAtMs }
}

export function visitorCookieAttributes(secure: boolean): {
  name: string
  path: string
  httpOnly: boolean
  secure: boolean
  sameSite: 'lax'
  maxAge: number
} {
  return {
    name: VISITOR_COOKIE_NAME,
    path: VISITOR_COOKIE_PATH,
    httpOnly: true,
    secure,
    sameSite: 'lax',
    maxAge: VISITOR_COOKIE_MAX_AGE_SECONDS,
  }
}

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  // btoa is available in Workers and modern Node
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(text: string): string {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/')
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
  const binary = atob(padded + pad)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export async function issueAssignmentContextToken(
  secret: string,
  payload: Omit<AssignmentContextPayload, 'v' | 'iat' | 'exp'> & {
    iat?: number
    exp?: number
  },
): Promise<string> {
  const iat = payload.iat ?? Date.now()
  const exp = payload.exp ?? iat + VISITOR_COOKIE_MAX_AGE_SECONDS * 1000
  const full: AssignmentContextPayload = {
    v: 1,
    visitor_id: payload.visitor_id,
    assignment_id: payload.assignment_id,
    experiment_version_id: payload.experiment_version_id,
    decision: payload.decision,
    iat,
    exp,
  }
  const body = base64UrlEncode(JSON.stringify(full))
  const sig = await hmacHex(secret, `${CONTEXT_TOKEN_PREFIX}\n${body}`)
  return `${CONTEXT_TOKEN_PREFIX}.${body}.${sig}`
}

export async function verifyAssignmentContextToken(
  secret: string,
  token: string | undefined | null,
  nowMs: number = Date.now(),
): Promise<AssignmentContextPayload | null> {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [prefix, body, sig] = parts
  if (prefix !== CONTEXT_TOKEN_PREFIX || !body || !sig) return null
  const expected = await hmacHex(secret, `${CONTEXT_TOKEN_PREFIX}\n${body}`)
  if (!timingSafeEqualHex(expected.toLowerCase(), sig.toLowerCase())) {
    return null
  }
  try {
    const payload = JSON.parse(base64UrlDecode(body)) as AssignmentContextPayload
    if (payload.v !== 1) return null
    if (typeof payload.visitor_id !== 'string') return null
    if (typeof payload.assignment_id !== 'string') return null
    if (!Number.isInteger(payload.experiment_version_id)) return null
    if (payload.decision !== 'A' && payload.decision !== 'B' && payload.decision !== 'OUT') {
      return null
    }
    if (payload.exp < nowMs) return null
    return payload
  } catch {
    return null
  }
}
