import type { CheckName, ReasonCode } from './types.js'

// Which check a failure code belongs to, and the code to use when a check FAILED without a
// more specific one. Codes with no check (CLAIMS_NOT_SATISFIED, UNSUPPORTED_FORMAT, ...) are
// verdicts on their own.
export const CHECK_FOR_CODE: Partial<Record<ReasonCode, CheckName>> = {
  SIGNATURE_INVALID: 'signature',
  MALFORMED_CREDENTIAL: 'signature',
  ISSUER_KEY_UNRESOLVED: 'issuerKey',
  EXPIRED: 'validity',
  NOT_YET_VALID: 'validity',
  STATUS_FAILED: 'status',
  REVOKED: 'status',
  HOLDER_BINDING_FAILED: 'holderBinding',
  NONCE_MISMATCH: 'holderBinding',
}

export const DEFAULT_CODE_FOR_CHECK: Record<CheckName, ReasonCode> = {
  signature: 'SIGNATURE_INVALID',
  issuerKey: 'ISSUER_KEY_UNRESOLVED',
  validity: 'EXPIRED',
  status: 'STATUS_FAILED',
  holderBinding: 'HOLDER_BINDING_FAILED',
}

// Stable error codes sent by credentials-service (`errors[].code`) and oid4vc-service
// (`errorCode`, `credentials[].errorCode`). They are the same strings as our reason codes.
// Free-text messages are never parsed; they are only shown as a short detail.
// PRESENTATION_DECLINED and REQUEST_EXPIRED are handled as states, not as check failures.
const CORE_CODES: readonly string[] = [
  'SIGNATURE_INVALID',
  'EXPIRED',
  'NOT_YET_VALID',
  'REVOKED',
  'HOLDER_BINDING_FAILED',
  'NONCE_MISMATCH',
  'CLAIMS_NOT_SATISFIED',
  'MALFORMED_CREDENTIAL',
  'ISSUER_KEY_UNRESOLVED',
  'UNSUPPORTED_FORMAT',
]

// null = absent or unknown code (the caller treats a failure with no known code as UPSTREAM_ERROR).
export function fromCoreCode(v: unknown): ReasonCode | null {
  return typeof v === 'string' && CORE_CODES.includes(v) ? (v as ReasonCode) : null
}

// Upstream text is shown as a reason "detail". Keep it short and single-line.
export function cleanDetail(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined
  const s = message.replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, 200) : undefined
}
