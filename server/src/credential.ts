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
    payload: vc,
  }
}

// null = format not supported (mdoc, pixelpass-compressed data, plain text, a VP, ...).
export function decodeCredential(input: unknown): DecodedCredential | null {
  if (isObj(input)) return decodeJsonLd(input)
  if (typeof input !== 'string') return null
  const text = input.trim()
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
