import { describe, expect, it } from 'vitest'
import { combineTrust, evaluateTrust, normalizeIssuer, parseTrustedIssuers } from '../src/trust.js'

const list = parseTrustedIssuers({
  issuers: [
    { id: 'did:web:issuer.example', name: 'Example University' },
    { id: 'did:web:sdjwt-only.example', formats: ['dc+sd-jwt'] },
  ],
})

describe('evaluateTrust', () => {
  it('is unknown (null) when no list is configured', () => {
    expect(evaluateTrust('did:web:anyone', 'dc+sd-jwt', null)).toEqual({ trusted: null, issuer: 'did:web:anyone' })
  })
  it('trusts a listed issuer and returns its name', () => {
    expect(evaluateTrust('did:web:issuer.example', 'ldp_vc', list)).toEqual({
      trusted: true,
      issuer: 'did:web:issuer.example',
      name: 'Example University',
    })
  })
  it('ignores a verification-method fragment on the issuer', () => {
    expect(evaluateTrust('did:web:issuer.example#key-1', null, list).trusted).toBe(true)
    expect(evaluateTrust({ id: 'did:web:issuer.example' }, null, list).trusted).toBe(true)
  })
  it('does not trust an issuer that is not listed', () => {
    expect(evaluateTrust('did:web:other.example', null, list)).toEqual({ trusted: false, issuer: 'did:web:other.example' })
  })
  it('fails closed when the issuer is missing but a list exists', () => {
    expect(evaluateTrust(undefined, null, list)).toEqual({ trusted: false, issuer: null })
  })
  it('applies the per-issuer format restriction', () => {
    expect(evaluateTrust('did:web:sdjwt-only.example', 'dc+sd-jwt', list).trusted).toBe(true)
    expect(evaluateTrust('did:web:sdjwt-only.example', 'ldp_vc', list).trusted).toBe(false)
    expect(evaluateTrust('did:web:sdjwt-only.example', null, list).trusted).toBe(false)
  })
})

describe('combineTrust', () => {
  it('is trusted only when every credential is trusted', () => {
    const a = { trusted: true, issuer: 'a', name: 'A' }
    expect(combineTrust([a, a]).trusted).toBe(true)
    expect(combineTrust([a, { trusted: false, issuer: 'b' }]).trusted).toBe(false)
    expect(combineTrust([a, { trusted: null, issuer: 'c' }]).trusted).toBeNull()
    expect(combineTrust([]).trusted).toBeNull()
  })
})

describe('parseTrustedIssuers', () => {
  it('rejects a malformed file', () => {
    expect(() => parseTrustedIssuers({})).toThrow()
    expect(() => parseTrustedIssuers({ issuers: [{ name: 'no id' }] })).toThrow()
  })
  it('normalizes ids', () => {
    expect(normalizeIssuer(' did:web:x#k ')).toBe('did:web:x')
    expect(normalizeIssuer(42)).toBeNull()
  })
})
