import { stripTrailingSlashes } from './slashes.js'
import type { Trust } from './types.js'

export interface TrustedIssuer {
  id: string
  name?: string
  // When set, the issuer is only trusted for these credential formats (e.g. "dc+sd-jwt").
  formats?: string[]
}
export interface TrustedIssuers {
  issuers: TrustedIssuer[]
}

export type TrustVerdict = { trusted: boolean | null; issuer: string | null; name?: string }

const asObject = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

// Issuer as a bare id: a string, or {id}; any "#fragment" (verification method) is dropped.
export function normalizeIssuer(v: unknown): string | null {
  const id = typeof v === 'string' ? v : asObject(v)?.id
  if (typeof id !== 'string') return null
  const s = stripTrailingSlashes(id.trim().split('#')[0])
  return s || null
}

export function parseTrustedIssuers(raw: unknown): TrustedIssuers {
  const list = asObject(raw)?.issuers
  if (!Array.isArray(list)) throw new Error('trusted issuers file: expected {"issuers": [...]}')
  const issuers = list.map((entry, i): TrustedIssuer => {
    const e = asObject(entry)
    const id = normalizeIssuer(e?.id)
    if (!e || !id) throw new Error(`trusted issuers file: issuers[${i}].id must be a non-empty string`)
    if (e.name !== undefined && typeof e.name !== 'string') throw new Error(`trusted issuers file: issuers[${i}].name must be a string`)
    if (e.formats !== undefined && !(Array.isArray(e.formats) && e.formats.every((f) => typeof f === 'string'))) {
      throw new Error(`trusted issuers file: issuers[${i}].formats must be an array of strings`)
    }
    return { id, name: e.name as string | undefined, formats: e.formats as string[] | undefined }
  })
  return { issuers }
}

// Trust is separate from cryptographic validity. No list configured => unknown (null).
// A list is configured but the issuer is missing or not on it => false (fail closed).
export function evaluateTrust(issuer: unknown, format: string | null, list: TrustedIssuers | null): TrustVerdict {
  const id = normalizeIssuer(issuer)
  if (!list) return { trusted: null, issuer: id }
  if (!id) return { trusted: false, issuer: null }
  const entry = list.issuers.find(
    (i) => i.id === id && (!i.formats?.length || (format !== null && i.formats.includes(format))),
  )
  return entry ? { trusted: true, issuer: id, name: entry.name } : { trusted: false, issuer: id }
}

// One trust verdict for a presentation with several credentials: all trusted => true,
// any untrusted => false, otherwise (some unknown) => null.
export function combineTrust(items: TrustVerdict[]): Trust {
  const first = items.find((i) => i.issuer) ?? items[0]
  const trust: Trust = { trusted: null, issuer: first?.issuer ?? null }
  if (first?.name) trust.name = first.name
  if (items.length === 0) return trust
  if (items.some((i) => i.trusted === false)) trust.trusted = false
  else if (items.every((i) => i.trusted === true)) trust.trusted = true
  return trust
}
