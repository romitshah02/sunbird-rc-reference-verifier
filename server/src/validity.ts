import type { CheckState } from './types.js'

// Epoch seconds (JWT NumericDate), epoch milliseconds, or an ISO-8601 string -> epoch ms.
// Anything else -> null.
export function parseTime(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? (Math.abs(v) < 1e11 ? v * 1000 : v) : null
  if (typeof v !== 'string' || !v.trim()) return null
  const s = v.trim()
  if (/^-?\d+(\.\d+)?$/.test(s)) return parseTime(Number(s))
  const ms = Date.parse(s)
  return Number.isNaN(ms) ? null : ms
}

export function toIso(v: unknown): string | null {
  const ms = parseTime(v)
  return ms === null ? null : new Date(ms).toISOString()
}

export interface ValidityOutcome {
  state: CheckState
  // Set when state is FAILED.
  code?: 'EXPIRED' | 'NOT_YET_VALID'
}

const present = (v: unknown) => v !== undefined && v !== null && v !== ''

// notBefore / notAfter are every candidate date found in the credential (nbf, validFrom,
// issuanceDate, exp, validUntil, expirationDate). All of them must hold, with `skewSeconds`
// of tolerance either way.
// - a date outside its window            -> FAILED (EXPIRED / NOT_YET_VALID)
// - no date at all                       -> OK (the credential sets no validity period)
// - a date we can't read                 -> NOT_CHECKED (never assume valid)
export function checkValidity(
  notBefore: unknown[],
  notAfter: unknown[],
  nowMs: number,
  skewSeconds: number,
): ValidityOutcome {
  const skew = skewSeconds * 1000
  const nb = notBefore.filter(present)
  const na = notAfter.filter(present)
  const nbMs = nb.map(parseTime)
  const naMs = na.map(parseTime)

  if (nbMs.some((t) => t !== null && nowMs + skew < t)) return { state: 'FAILED', code: 'NOT_YET_VALID' }
  if (naMs.some((t) => t !== null && nowMs - skew > t)) return { state: 'FAILED', code: 'EXPIRED' }
  if (nbMs.some((t) => t === null) || naMs.some((t) => t === null)) return { state: 'NOT_CHECKED' }
  return { state: 'OK' }
}

// FAILED wins, then OK, otherwise NOT_CHECKED. Used when two sources report on the same check.
export function combineStates(a: CheckState, b: CheckState): CheckState {
  if (a === 'FAILED' || b === 'FAILED') return 'FAILED'
  if (a === 'OK' || b === 'OK') return 'OK'
  return 'NOT_CHECKED'
}

// One state for a set of items (e.g. every credential in a presentation). Empty => NOT_CHECKED.
export function aggregateStates(states: CheckState[]): CheckState {
  if (states.length === 0) return 'NOT_CHECKED'
  if (states.includes('FAILED')) return 'FAILED'
  return states.every((s) => s === 'OK') ? 'OK' : 'NOT_CHECKED'
}
