// Age-check helpers shared by the BFF tests and the SPA. Pure and free of Node and DOM APIs.
// A credential that proves age carries boolean claims named age_over_NN (ISO 18013-5 naming).

import type { VerifyResult } from './types.js'

const AGE_FIELD = /^age_over_(\d{1,3})$/

export const ageField = (threshold: number): string => `age_over_${threshold}`

// The thresholds a schema offers, ascending: one per age_over_NN field it declares.
export function ageThresholds(fields: readonly { name: string }[]): number[] {
  const found = fields.flatMap((f) => {
    const m = AGE_FIELD.exec(f.name)
    return m ? [Number(m[1])] : []
  })
  return [...new Set(found)].sort((a, b) => a - b)
}

// Every value the result holds under `field`: at the top level (a scanned credential) or one level
// down (a presentation, whose claims are grouped by the id of the credential query).
function claimValues(claims: Record<string, unknown> | undefined, field: string): unknown[] {
  if (!claims) return []
  const found: unknown[] = []
  if (field in claims) found.push(claims[field])
  for (const group of Object.values(claims)) {
    if (group && typeof group === 'object' && !Array.isArray(group) && field in group) {
      found.push((group as Record<string, unknown>)[field])
    }
  }
  return found
}

// Allowed only when the credential is fully valid AND says the holder is over the threshold.
// Fails closed: an untrusted issuer, an incomplete check, a false flag, an absent flag or a
// conflicting duplicate all mean not allowed.
export function ageVerdict(result: VerifyResult, threshold: number): boolean {
  if (result.overall !== 'VALID') return false
  const values = claimValues(result.claims, ageField(threshold))
  return values.length > 0 && values.every((v) => v === true)
}
