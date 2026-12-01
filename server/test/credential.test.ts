import { describe, expect, it } from 'vitest'
import { decodeCredential } from '../src/credential.js'
import { disclosure, jwt } from './helpers.js'

describe('decodeCredential', () => {
  it('decodes a JWT VC', () => {
    const d = decodeCredential(
      jwt({ iss: 'did:web:i.example#k', nbf: 100, exp: 200, vc: { type: ['VerifiableCredential', 'Degree'], credentialSubject: { name: 'A' } } }),
    )
    expect(d).toMatchObject({ format: 'jwt_vc_json', issuer: 'did:web:i.example', type: 'Degree', claims: { name: 'A' } })
    expect(d?.notBefore).toContain(100)
    expect(d?.notAfter).toContain(200)
  })

  it('decodes an SD-JWT VC and rebuilds disclosed claims', () => {
    const sd = `${jwt({ iss: 'did:web:i.example', vct: 'urn:vct:x', exp: 5, _sd: ['h'], cnf: { jwk: {} } }, { alg: 'EdDSA', typ: 'dc+sd-jwt' })}~${disclosure('program', 'BSc')}~`
    const d = decodeCredential(sd)
    expect(d).toMatchObject({ format: 'dc+sd-jwt', issuer: 'did:web:i.example', type: 'urn:vct:x', hasKeyBinding: false })
    expect(d?.claims).toEqual({ vct: 'urn:vct:x', program: 'BSc' })
  })

  it('detects an attached key-binding JWT', () => {
    const sd = `${jwt({ iss: 'did:web:i.example' }, { typ: 'vc+sd-jwt' })}~${disclosure('a', 1)}~${jwt({ nonce: 'n' })}`
    const d = decodeCredential(sd)
    expect(d).toMatchObject({ format: 'vc+sd-jwt', hasKeyBinding: true })
    expect(d?.claims.a).toBe(1)
  })

  it('decodes JSON-LD given as an object or a JSON string', () => {
    const vc = { type: ['VerifiableCredential', 'Pass'], issuer: { id: 'did:web:i.example' }, issuanceDate: '2026-01-01T00:00:00Z', credentialSubject: { id: 'x' }, proof: {} }
    expect(decodeCredential(vc)).toMatchObject({ format: 'ldp_vc', issuer: 'did:web:i.example', type: 'Pass' })
    expect(decodeCredential(JSON.stringify(vc))?.payload).toEqual(vc)
  })

  it('returns null for unsupported input', () => {
    expect(decodeCredential('hello world')).toBeNull()
    expect(decodeCredential('A1B2C3-pixelpass-ish $%*')).toBeNull()
    expect(decodeCredential('a.b')).toBeNull()
    expect(decodeCredential({ type: ['VerifiablePresentation'] })).toBeNull()
    expect(decodeCredential(42)).toBeNull()
  })
})
