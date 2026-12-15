import { inflateSync } from 'node:zlib'
import { normalizeIssuer } from './trust.js'

// Local, unverified decoding of a credential. Used only to read the issuer, dates and a claim
// preview; nothing here is trusted until credentials-service has verified the signature.

export type CredentialFormat = 'dc+sd-jwt' | 'vc+sd-jwt' | 'jwt_vc_json' | 'ldp_vc'

export interface DecodedCredential {
  format: CredentialFormat
  issuer: string | null
  type: string | null
  notBefore: unknown[]
  notAfter: unknown[]
  claims: Record<string, unknown>
  // SD-JWT only: a key-binding JWT is attached after the last "~".
  hasKeyBinding: boolean
  // The credential carries a revocation status entry (`credentialStatus`, or `status` in an SD-JWT).
  hasStatus: boolean
  // What to send to credentials-service as `verifiableCredential`.
  payload: string | Record<string, unknown>
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function b64urlJson(segment: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
  } catch {
    return undefined
  }
}

// "VerifiableCredential" is on every VC; the useful type is the other one.
function pickType(t: unknown): string | null {
  const list = (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === 'string')
  return list.filter((x) => x !== 'VerifiableCredential').pop() ?? list[0] ?? null
}

function decodeSdJwt(text: string): DecodedCredential | null {
  const parts = text.split('~')
  const jwt = parts[0].split('.')
  if (jwt.length !== 3) return null
  const header = b64urlJson(jwt[0])
  const payload = b64urlJson(jwt[1])
  if (!isObj(header) || !isObj(payload)) return null

  const hasKeyBinding = parts[parts.length - 1] !== ''
  const disclosures = parts.slice(1, hasKeyBinding ? -1 : undefined).filter(Boolean)

  const claims: Obj = { ...payload }
  for (const k of ['_sd', '_sd_alg', 'cnf', 'iss', 'iat', 'nbf', 'exp', 'status']) delete claims[k]
  for (const d of disclosures) {
    const decoded = b64urlJson(d)
    // [salt, name, value]; 2-element array-element disclosures are skipped.
    if (Array.isArray(decoded) && decoded.length === 3 && typeof decoded[1] === 'string') claims[decoded[1]] = decoded[2]
  }

  return {
    format: header.typ === 'vc+sd-jwt' ? 'vc+sd-jwt' : 'dc+sd-jwt',
    issuer: normalizeIssuer(payload.iss),
    type: typeof payload.vct === 'string' ? payload.vct : null,
    notBefore: [payload.nbf],
    notAfter: [payload.exp],
    claims,
    hasKeyBinding,
    hasStatus: payload.status !== undefined,
    payload: text,
  }
}

function decodeJwtVc(text: string): DecodedCredential | null {
  const segs = text.split('.')
  if (segs.length !== 3) return null
  const payload = b64urlJson(segs[1])
  if (!isObj(payload)) return null
  const vc: Obj = isObj(payload.vc) ? payload.vc : {}
  const subject: Obj = isObj(vc.credentialSubject) ? vc.credentialSubject : isObj(payload.credentialSubject) ? payload.credentialSubject : {}
  return {
    format: 'jwt_vc_json',
    issuer: normalizeIssuer(payload.iss ?? vc.issuer),
    type: pickType(vc.type),
    notBefore: [payload.nbf, vc.validFrom, vc.issuanceDate],
    notAfter: [payload.exp, vc.validUntil, vc.expirationDate],
    claims: { ...subject },
    hasKeyBinding: false,
    hasStatus: [vc.credentialStatus, payload.credentialStatus, payload.status].some((x) => x !== undefined),
    payload: text,
  }
}

function decodeJsonLd(vc: Obj): DecodedCredential | null {
  const types = ([] as unknown[]).concat(vc.type ?? [])
  if (types.includes('VerifiablePresentation')) return null
  return {
    format: 'ldp_vc',
    issuer: normalizeIssuer(vc.issuer),
    type: pickType(vc.type),
    notBefore: [vc.validFrom, vc.issuanceDate],
    notAfter: [vc.validUntil, vc.expirationDate],
    claims: isObj(vc.credentialSubject) ? { ...vc.credentialSubject } : {},
    hasKeyBinding: false,
    hasStatus: vc.credentialStatus !== undefined,
    payload: vc,
  }
}

const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
// PixelPass (used by Inji) = zlib deflate, then base45 (RFC 9285). Capped so a small QR cannot expand to a huge string.
const PIXELPASS_MAX_BYTES = 1_000_000

function pixelPassText(text: string): string | null {
  if (text.length < 40 || [...text].some((c) => !B45.includes(c))) return null
  const bytes: number[] = []
  for (let i = 0; i < text.length; i += 3) {
    const [c, d, e] = [B45.indexOf(text[i]), B45.indexOf(text[i + 1] ?? ''), text[i + 2] === undefined ? -1 : B45.indexOf(text[i + 2])]
    if (d < 0) return null
    const n = c + d * 45 + (e < 0 ? 0 : e * 45 * 45)
    if (e < 0 ? i + 2 !== text.length || n > 255 : n > 65535) return null
    bytes.push(...(e < 0 ? [n] : [n >> 8, n & 255]))
  }
  try {
    return inflateSync(Buffer.from(bytes), { maxOutputLength: PIXELPASS_MAX_BYTES }).toString('utf8')
  } catch {
    return null
  }
}

function decodePlain(input: unknown): DecodedCredential | null {
  if (isObj(input)) return decodeJsonLd(input)
  if (typeof input !== 'string') return null
  let text = input.trim()
  // Inji JSON-encodes the credential before packing it, so a compact JWT or SD-JWT arrives in quotes.
  if (text.startsWith('"')) {
    try {
      const unquoted: unknown = JSON.parse(text)
      if (typeof unquoted !== 'string') return null
      text = unquoted.trim()
    } catch {
      return null
    }
  }
  if (text.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(text)
      return isObj(parsed) ? decodeJsonLd(parsed) : null
    } catch {
      return null
    }
  }
  if (!/^[A-Za-z0-9_\-.~]+$/.test(text)) return null
  return text.includes('~') ? decodeSdJwt(text) : decodeJwtVc(text)
}

// null = format not supported (mdoc, plain text, a VP, ...). A PixelPass-compressed credential is
// unwrapped once and then decoded like any other.
export function decodeCredential(input: unknown): DecodedCredential | null {
  const decoded = decodePlain(input)
  if (decoded || typeof input !== 'string') return decoded
  const inner = pixelPassText(input.trim())
  return inner === null ? null : decodePlain(inner)
}
