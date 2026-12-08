import { describe, expect, it } from 'vitest'
import { decodeCredential } from '../src/credential.js'
import { assemble, failureResult, isCoreVerifyShape, mapDirectVerify, mapPresentationStatus, notChecked } from '../src/result.js'
import { parseTrustedIssuers } from '../src/trust.js'
import type { VerifyResult } from '../src/types.js'
import { jwt } from './helpers.js'

const NOW = Date.parse('2026-06-01T12:00:00Z')
const opts = { nowMs: NOW, skewSeconds: 60, trusted: null }
const secs = (offset: number) => Math.floor(NOW / 1000) + offset
const codes = (r: VerifyResult) => r.reasons.map((x) => x.code)

const goodVc = () =>
  decodeCredential(jwt({ iss: 'did:web:issuer.example', nbf: secs(-3600), exp: secs(3600), vc: { credentialSubject: { name: 'Asha' } } }))!
// Same credential, but it names a revocation status entry, so core is expected to report on it.
const revocableVc = () =>
  decodeCredential(
    jwt({ iss: 'did:web:issuer.example', nbf: secs(-3600), exp: secs(3600), vc: { credentialStatus: { id: 'https://s.example/1#5' }, credentialSubject: { name: 'Asha' } } }),
  )!
const coreOk = { status: 'OK', checks: [{ revoked: 'OK', expired: 'OK', proof: 'OK' }] }

describe('mapDirectVerify (JWT VC)', () => {
  it('is VALID when every required check is OK; trust stays unknown without a list', () => {
    const r = mapDirectVerify(coreOk, goodVc(), opts)
    expect(r.overall).toBe('VALID')
    expect(r.cryptographicallyValid).toBe(true)
    expect(r.checks).toEqual({ signature: 'OK', issuerKey: 'OK', validity: 'OK', status: 'OK', holderBinding: 'NOT_CHECKED' })
    expect(r.trust).toEqual({ trusted: null, issuer: 'did:web:issuer.example' })
    expect(r.reasons).toEqual([])
    expect(r.claims).toEqual({ name: 'Asha' })
  })

  it('keeps cryptographic validity separate from trust', () => {
    const trusted = parseTrustedIssuers({ issuers: [{ id: 'did:web:someone-else.example' }] })
    const r = mapDirectVerify(coreOk, goodVc(), { ...opts, trusted })
    expect(r.cryptographicallyValid).toBe(true)
    expect(r.trust.trusted).toBe(false)
    expect(codes(r)).toContain('ISSUER_UNTRUSTED')
    expect(r.overall).toBe('UNTRUSTED')
  })

  it('an untrusted issuer plus an unperformed required check stays INVALID, not UNTRUSTED', () => {
    const trusted = parseTrustedIssuers({ issuers: [{ id: 'did:web:someone-else.example' }] })
    const r = mapDirectVerify({ status: 'OK', checks: [{ expired: 'OK', proof: 'OK' }] }, revocableVc(), { ...opts, trusted })
    expect(r.checks.status).toBe('NOT_CHECKED')
    expect(r.trust.trusted).toBe(false)
    expect(r.overall).toBe('INVALID')
  })

  it('reports a trusted issuer with its name', () => {
    const trusted = parseTrustedIssuers({ issuers: [{ id: 'did:web:issuer.example', name: 'Example' }] })
    const r = mapDirectVerify(coreOk, goodVc(), { ...opts, trusted })
    expect(r.trust).toEqual({ trusted: true, issuer: 'did:web:issuer.example', name: 'Example' })
    expect(r.overall).toBe('VALID')
  })

  it('status is NOT_APPLICABLE, and the result still VALID, for a credential with no status entry', () => {
    const r = mapDirectVerify({ status: 'OK', checks: [{ expired: 'OK', proof: 'OK' }] }, goodVc(), opts)
    expect(r.checks.status).toBe('NOT_APPLICABLE')
    expect(r.overall).toBe('VALID')
    expect(r.reasons).toEqual([])
  })

  it('is INCOMPLETE, never VALID, when a credential has a status entry core does not report on', () => {
    const r = mapDirectVerify({ status: 'OK', checks: [{ expired: 'OK', proof: 'OK' }] }, revocableVc(), opts)
    expect(r.checks.status).toBe('NOT_CHECKED')
    expect(r.overall).toBe('INCOMPLETE')
    expect(codes(r)).toContain('STATUS_NOT_CHECKED')
  })

  it('fails a revoked credential', () => {
    const r = mapDirectVerify({ status: 'NOK', checks: [{ revoked: 'NOK', expired: 'OK', proof: 'OK' }] }, goodVc(), opts)
    expect(r.checks.status).toBe('FAILED')
    expect(codes(r)).toEqual(['REVOKED'])
    expect(r.overall).toBe('INVALID')
  })

  it('checks expiry itself, even when core says OK', () => {
    const vc = decodeCredential(jwt({ iss: 'did:web:i.example', exp: secs(-600) }))!
    const r = mapDirectVerify(coreOk, vc, opts)
    expect(r.checks.validity).toBe('FAILED')
    expect(codes(r)).toEqual(['EXPIRED'])
    // The signature is fine: expiry does not make the credential cryptographically invalid.
    expect(r.cryptographicallyValid).toBe(true)
  })

  it('reports not-yet-valid, and allows clock skew', () => {
    const future = decodeCredential(jwt({ iss: 'did:web:i.example', nbf: secs(600), exp: secs(7200) }))!
    expect(codes(mapDirectVerify(coreOk, future, opts))).toContain('NOT_YET_VALID')
    const nearly = decodeCredential(jwt({ iss: 'did:web:i.example', nbf: secs(30), exp: secs(7200) }))!
    expect(mapDirectVerify(coreOk, nearly, opts).checks.validity).toBe('OK')
  })

  it('uses core expired / notYetValid flags (outer JWT exp and nbf)', () => {
    const vc = decodeCredential(jwt({ iss: 'did:web:i.example' }))!
    const notYet = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'OK', revoked: 'OK', expired: 'OK', notYetValid: 'NOK' }] }, vc, opts)
    expect(notYet.checks.validity).toBe('FAILED')
    expect(codes(notYet)).toEqual(['NOT_YET_VALID'])
    const expired = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'OK', revoked: 'OK', expired: 'NOK' }] }, vc, opts)
    expect(codes(expired)).toEqual(['EXPIRED'])
  })

  it('leaves validity NOT_CHECKED when the credential carries no dates', () => {
    const vc = decodeCredential(jwt({ iss: 'did:web:i.example' }))!
    const r = mapDirectVerify(coreOk, vc, opts)
    expect(r.checks.validity).toBe('NOT_CHECKED')
    expect(r.overall).toBe('INCOMPLETE')
    expect(r.reasons).toContainEqual({ code: 'CHECK_NOT_CHECKED', detail: 'validity' })
  })

  it('maps a bad proof to SIGNATURE_INVALID and hides claims', () => {
    const r = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'NOK', expired: 'OK' }], errors: [{ message: 'Invalid signature', code: 'SIGNATURE_INVALID' }] }, goodVc(), opts)
    expect(r.checks.signature).toBe('FAILED')
    expect(r.cryptographicallyValid).toBe(false)
    expect(r.reasons).toContainEqual({ code: 'SIGNATURE_INVALID', detail: 'Invalid signature' })
    expect(r.claims).toBeUndefined()
    expect(r.overall).toBe('INVALID')
  })

  it('a NOK proof without an error code is still a bad signature', () => {
    const r = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'NOK', expired: 'OK' }] }, goodVc(), opts)
    expect(codes(r)).toContain('SIGNATURE_INVALID')
    expect(r.overall).toBe('INVALID')
  })

  it('maps MALFORMED_CREDENTIAL', () => {
    const r = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'NOK' }], errors: [{ message: 'bad', code: 'MALFORMED_CREDENTIAL' }] }, goodVc(), opts)
    expect(codes(r)).toContain('MALFORMED_CREDENTIAL')
    expect(codes(r)).not.toContain('SIGNATURE_INVALID')
    expect(r.overall).toBe('INVALID')
  })

  it('does not parse error text: a NOK with no known code is UPSTREAM_ERROR, INCOMPLETE', () => {
    const r = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'OK', revoked: 'OK', expired: 'OK' }], errors: [{ message: 'Invalid signature' }] }, goodVc(), opts)
    expect(codes(r)).toEqual(['UPSTREAM_ERROR'])
    expect(r.overall).toBe('INCOMPLETE')
  })

  it('maps an unresolvable issuer to ISSUER_KEY_UNRESOLVED without claiming the signature is bad', () => {
    const r = mapDirectVerify({ status: 'NOK', checks: [{ proof: 'NOK' }], errors: [{ message: 'Could not resolve issuer DID document', code: 'ISSUER_KEY_UNRESOLVED' }] }, goodVc(), opts)
    expect(r.checks.issuerKey).toBe('FAILED')
    expect(r.checks.signature).toBe('NOT_CHECKED')
    expect(codes(r)).toContain('ISSUER_KEY_UNRESOLVED')
    expect(r.cryptographicallyValid).toBe(false)
  })
})

describe('mapDirectVerify (SD-JWT)', () => {
  const sdjwt = (withKb: boolean) =>
    decodeCredential(`${jwt({ iss: 'did:web:i.example', exp: secs(3600), vct: 'urn:x' }, { typ: 'dc+sd-jwt' })}~${withKb ? jwt({ nonce: 'n' }) : ''}`)!

  it('never checks holder binding on direct verification, and is still VALID', () => {
    for (const withKb of [true, false]) {
      const r = mapDirectVerify(coreOk, sdjwt(withKb), opts)
      expect(r.checks.holderBinding).toBe('NOT_CHECKED')
      expect(r.overall).toBe('VALID')
      expect(r.reasons).toEqual([])
    }
  })

  it('does not emit HOLDER_BINDING_FAILED, even if core reports it', () => {
    const r = mapDirectVerify(
      { status: 'NOK', checks: [{ proof: 'NOK', expired: 'OK' }], errors: [{ message: 'x', code: 'HOLDER_BINDING_FAILED' }] },
      sdjwt(false),
      opts,
    )
    expect(r.checks.holderBinding).toBe('NOT_CHECKED')
    expect(codes(r)).toContain('SIGNATURE_INVALID')
    expect(codes(r)).not.toContain('HOLDER_BINDING_FAILED')
  })
})

describe('failure results', () => {
  it('UNSUPPORTED_FORMAT and UPSTREAM_ERROR are never VALID and carry a single reason', () => {
    for (const code of ['UNSUPPORTED_FORMAT', 'UPSTREAM_ERROR'] as const) {
      const r = failureResult(code)
      expect(r.overall).toBe('INCOMPLETE')
      expect(r.cryptographicallyValid).toBe(false)
      expect(codes(r)).toEqual([code])
    }
  })
  it('assemble never reports VALID while a required check is NOT_CHECKED', () => {
    const r = assemble({ checks: { ...notChecked(), signature: 'OK', issuerKey: 'OK', validity: 'OK' }, reasons: [], required: ['signature', 'issuerKey', 'validity', 'status'], trust: { trusted: null, issuer: null } })
    expect(r.overall).toBe('INCOMPLETE')
  })
  it('CLAIMS_NOT_SATISFIED is INVALID even when every check is OK', () => {
    const r = assemble({
      checks: { signature: 'OK', issuerKey: 'OK', validity: 'OK', status: 'OK', holderBinding: 'OK' },
      reasons: [{ code: 'CLAIMS_NOT_SATISFIED' }],
      required: ['signature', 'issuerKey', 'validity', 'status', 'holderBinding'],
      trust: { trusted: null, issuer: null },
    })
    expect(r.overall).toBe('INVALID')
  })
  it('UPSTREAM_ERROR is INCOMPLETE even when every check is OK', () => {
    const r = assemble({
      checks: { signature: 'OK', issuerKey: 'OK', validity: 'OK', status: 'OK', holderBinding: 'OK' },
      reasons: [{ code: 'UPSTREAM_ERROR' }],
      required: ['signature', 'issuerKey', 'validity', 'status'],
      trust: { trusted: null, issuer: null },
    })
    expect(r.overall).toBe('INCOMPLETE')
  })
  it('recognises the credentials-service response shape', () => {
    expect(isCoreVerifyShape(coreOk)).toBe(true)
    expect(isCoreVerifyShape({ message: 'Internal server error' })).toBe(false)
    expect(isCoreVerifyShape(undefined)).toBe(false)
  })
})

describe('mapPresentationStatus', () => {
  const cred = (over: Record<string, unknown> = {}) => ({
    queryId: 'q1',
    format: 'dc+sd-jwt',
    issuer: 'did:web:issuer.example',
    type: 'urn:vct:enrolment',
    validFrom: new Date(NOW - 3600_000).toISOString(),
    validUntil: new Date(NOW + 3600_000).toISOString(),
    checks: { signature: 'OK', validity: 'OK', status: 'OK' },
    ...over,
  })
  const verified = (over: Record<string, unknown> = {}) => ({
    status: 'verified',
    verified: true,
    checks: { holderBinding: 'OK' },
    claims: { q1: { program: 'BSc' } },
    holderDid: 'did:key:z6Mk',
    credentials: [cred()],
    ...over,
  })

  it('stays pending until the wallet answers', () => {
    expect(mapPresentationStatus({ status: 'pending' }, opts)).toEqual({ state: 'pending' })
    expect(mapPresentationStatus(undefined, opts)).toEqual({ state: 'pending' })
  })

  it('maps a verified presentation to VALID with credentials, claims and no holder DID', () => {
    const r = mapPresentationStatus(verified(), opts) as VerifyResult
    expect(r.overall).toBe('VALID')
    expect(r.checks).toEqual({ signature: 'OK', issuerKey: 'OK', validity: 'OK', status: 'OK', holderBinding: 'OK' })
    expect(r.claims).toEqual({ q1: { program: 'BSc' } })
    expect(r.credentials?.[0]).toMatchObject({ format: 'dc+sd-jwt', issuer: 'did:web:issuer.example', trusted: null })
    expect(JSON.stringify(r)).not.toContain('did:key')
  })

  it('applies the trusted-issuers list per credential', () => {
    const trusted = parseTrustedIssuers({ issuers: [{ id: 'did:web:issuer.example', name: 'Example' }] })
    const ok = mapPresentationStatus(verified(), { ...opts, trusted }) as VerifyResult
    expect(ok.trust).toEqual({ trusted: true, issuer: 'did:web:issuer.example', name: 'Example' })
    const bad = mapPresentationStatus(verified({ credentials: [cred({ issuer: 'did:web:rogue.example' })] }), { ...opts, trusted }) as VerifyResult
    expect(bad.cryptographicallyValid).toBe(true)
    expect(bad.trust.trusted).toBe(false)
    expect(codes(bad)).toContain('ISSUER_UNTRUSTED')
  })

  it('checks validity itself from the credential dates', () => {
    const r = mapPresentationStatus(verified({ credentials: [cred({ validUntil: new Date(NOW - 600_000).toISOString() })] }), opts) as VerifyResult
    expect(r.checks.validity).toBe('FAILED')
    expect(codes(r)).toContain('EXPIRED')
    expect(r.overall).toBe('INVALID')
  })

  it('does not assume status when the upstream omits it', () => {
    const r = mapPresentationStatus(verified({ credentials: [cred({ checks: { signature: 'OK', validity: 'OK' } })] }), opts) as VerifyResult
    expect(r.checks.status).toBe('NOT_CHECKED')
    expect(r.overall).toBe('INCOMPLETE')
    expect(codes(r)).toContain('STATUS_NOT_CHECKED')
  })

  it('stays INCOMPLETE with an older upstream that has no per-credential detail', () => {
    const r = mapPresentationStatus({ status: 'verified', verified: true, checks: { holderBinding: 'OK' }, claims: {} }, opts) as VerifyResult
    expect(r.checks).toMatchObject({ signature: 'OK', issuerKey: 'OK', validity: 'NOT_CHECKED', status: 'NOT_CHECKED' })
    expect(r.overall).toBe('INCOMPLETE')
  })

  it('fails when a credential signature is reported FAILED', () => {
    const r = mapPresentationStatus(
      { status: 'failed', verified: false, errorCode: 'SIGNATURE_INVALID', error: 'Error: SD-JWT+KB presentation invalid', credentials: [cred({ checks: { signature: 'FAILED', validity: 'OK', status: 'OK' } })] },
      opts,
    ) as VerifyResult
    expect(r.checks.signature).toBe('FAILED')
    expect(r.cryptographicallyValid).toBe(false)
    expect(r.claims).toBeUndefined()
    expect(r.overall).toBe('INVALID')
  })

  it('maps a revoked credential (status FAILED) to REVOKED', () => {
    const r = mapPresentationStatus(verified({ credentials: [cred({ checks: { signature: 'OK', validity: 'OK', status: 'FAILED' } })] }), opts) as VerifyResult
    expect(r.checks.status).toBe('FAILED')
    expect(codes(r)).toEqual(['REVOKED'])
    expect(r.overall).toBe('INVALID')
  })

  it.each([
    ['SIGNATURE_INVALID', 'signature'],
    ['EXPIRED', 'validity'],
    ['NOT_YET_VALID', 'validity'],
    ['REVOKED', 'status'],
    ['HOLDER_BINDING_FAILED', 'holderBinding'],
    ['NONCE_MISMATCH', 'holderBinding'],
    ['MALFORMED_CREDENTIAL', 'signature'],
    ['ISSUER_KEY_UNRESOLVED', 'issuerKey'],
  ] as const)('maps top-level errorCode %s to a failed %s check', (errorCode, check) => {
    const r = mapPresentationStatus({ status: 'failed', verified: false, errorCode, error: 'free text is only a detail' }, opts) as VerifyResult
    expect(r.checks[check]).toBe('FAILED')
    expect(codes(r)).toContain(errorCode)
    expect(r.overall).toBe('INVALID')
  })

  it('maps UNSUPPORTED_FORMAT to INCOMPLETE', () => {
    const r = mapPresentationStatus({ status: 'failed', verified: false, errorCode: 'UNSUPPORTED_FORMAT' }, opts) as VerifyResult
    expect(codes(r)).toEqual(['UNSUPPORTED_FORMAT'])
    expect(r.overall).toBe('INCOMPLETE')
  })

  it('CLAIMS_NOT_SATISFIED is INVALID even though the credentials verified', () => {
    const r = mapPresentationStatus(verified({ verified: false, status: 'failed', errorCode: 'CLAIMS_NOT_SATISFIED' }), opts) as VerifyResult
    expect(codes(r)).toEqual(['CLAIMS_NOT_SATISFIED'])
    expect(r.overall).toBe('INVALID')
  })

  it('uses the credential errorCode for an unresolvable issuer key', () => {
    const r = mapPresentationStatus(
      { status: 'failed', verified: false, errorCode: 'ISSUER_KEY_UNRESOLVED', credentials: [cred({ checks: { signature: 'FAILED', validity: 'OK', status: 'OK' }, errorCode: 'ISSUER_KEY_UNRESOLVED' })] },
      opts,
    ) as VerifyResult
    expect(r.checks.issuerKey).toBe('FAILED')
    expect(r.checks.signature).toBe('NOT_CHECKED')
    expect(codes(r)).toContain('ISSUER_KEY_UNRESOLVED')
    expect(codes(r)).not.toContain('SIGNATURE_INVALID')
  })

  it('uses the credential errorCode for not-yet-valid', () => {
    const r = mapPresentationStatus(
      { status: 'failed', verified: false, credentials: [cred({ checks: { signature: 'OK', validity: 'FAILED', status: 'OK' }, errorCode: 'NOT_YET_VALID' })], checks: { holderBinding: 'OK' } },
      opts,
    ) as VerifyResult
    expect(codes(r)).toEqual(['NOT_YET_VALID'])
  })

  it('does not parse the error text: no errorCode is UPSTREAM_ERROR, never VALID', () => {
    for (const up of [
      { status: 'failed', verified: false, error: 'Error: embedded VC revoked' },
      { status: 'failed', verified: false, errorCode: 'SOMETHING_NEW', error: 'Error: PEX not satisfied' },
    ]) {
      const r = mapPresentationStatus(up, opts) as VerifyResult
      expect(codes(r)).toEqual(['UPSTREAM_ERROR'])
      expect(r.overall).toBe('INCOMPLETE')
    }
  })

  it('an unknown errorCode with all checks OK is still not VALID', () => {
    const r = mapPresentationStatus(verified({ verified: false, status: 'failed', errorCode: 'SOMETHING_NEW' }), opts) as VerifyResult
    expect(codes(r)).toEqual(['UPSTREAM_ERROR'])
    expect(r.overall).toBe('INCOMPLETE')
  })

  it('reports a wallet decline (errorCode PRESENTATION_DECLINED) as declined', () => {
    expect(mapPresentationStatus({ status: 'failed', verified: false, errorCode: 'PRESENTATION_DECLINED', error: 'access_denied' }, opts)).toEqual({
      state: 'declined',
      reasons: [{ code: 'PRESENTATION_DECLINED' }],
    })
  })

  it('does not treat "missing vp_token" text as a decline', () => {
    const r = mapPresentationStatus({ status: 'failed', verified: false, error: 'Error: missing vp_token' }, opts) as VerifyResult
    expect(r.state).toBe('done')
    expect(codes(r)).toEqual(['UPSTREAM_ERROR'])
  })

  it('reports errorCode REQUEST_EXPIRED as expired', () => {
    expect(mapPresentationStatus({ status: 'failed', verified: false, errorCode: 'REQUEST_EXPIRED' }, opts)).toEqual({
      state: 'expired',
      reasons: [{ code: 'REQUEST_EXPIRED' }],
    })
  })
})
