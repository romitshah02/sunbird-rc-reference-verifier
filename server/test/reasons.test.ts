import { describe, expect, it } from 'vitest'
import { cleanDetail, fromCoreCode } from '../src/reasons.js'

describe('fromCoreCode', () => {
  it.each([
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
  ])('accepts %s', (code) => {
    expect(fromCoreCode(code)).toBe(code)
  })
  it('returns null for unknown, absent and non-string codes (free text is never parsed)', () => {
    expect(fromCoreCode('SOMETHING_NEW')).toBeNull()
    expect(fromCoreCode('Invalid signature')).toBeNull()
    expect(fromCoreCode(undefined)).toBeNull()
    expect(fromCoreCode(42)).toBeNull()
  })
})

describe('cleanDetail', () => {
  it('collapses whitespace and truncates', () => {
    expect(cleanDetail('a\n  b')).toBe('a b')
    expect(cleanDetail('x'.repeat(500))).toHaveLength(200)
    expect(cleanDetail(undefined)).toBeUndefined()
  })
})
