import { deflateSync } from 'node:zlib'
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

  it('unpacks a PixelPass (zlib + base45) credential', () => {
    const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
    const b45 = (b: Buffer) => {
      let out = ''
      for (let i = 0; i < b.length; i += 2) {
        const n = i + 1 < b.length ? b[i] * 256 + b[i + 1] : b[i]
        out += B45[n % 45] + B45[Math.floor(n / 45) % 45] + (i + 1 < b.length ? B45[Math.floor(n / 2025)] : '')
      }
      return out
    }
    const vc = { type: ['VerifiableCredential', 'Pass'], issuer: 'did:web:i.example', issuanceDate: '2026-01-01T00:00:00Z', credentialSubject: { id: 'x', name: 'Asha Rao' }, proof: {} }
    const compact = jwt({ iss: 'did:web:i.example', vc: { credentialSubject: { name: 'A' } } })
    // The last entry is what Inji packs: the compact credential JSON-encoded, so wrapped in quotes.
    for (const text of [JSON.stringify(vc), compact, JSON.stringify(compact)]) {
      const d = decodeCredential(b45(deflateSync(Buffer.from(text))))
      expect(d).toMatchObject({ issuer: 'did:web:i.example' })
    }
    expect(decodeCredential(b45(deflateSync(Buffer.from('not a credential, just some text to compress')))) ).toBeNull()
    expect(decodeCredential('A'.repeat(60))).toBeNull()
  })
})
