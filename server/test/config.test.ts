import { describe, expect, it } from 'vitest'
import { DEFAULT_VP_FORMATS, loadConfig, parsePresets, publicConfig, vpFormatsFor } from '../src/config.js'

const io = { baseDir: '/x', readText: () => null }
const dcql = { credentials: [{ id: 'q', format: 'dc+sd-jwt' }] }
const pex = { id: 'p', input_descriptors: [{ id: 'd', constraints: { fields: [{ path: ['$.vc'] }] } }] }
const preset = (extra: Record<string, unknown>) => ({ id: 'a', label: 'A', ...extra })

describe('parsePresets', () => {
  it('accepts a DCQL preset and a Presentation Exchange preset', () => {
    const [a, b] = parsePresets([preset({ dcql }), { ...preset({ presentationDefinition: pex }), id: 'b' }])
    expect(a.dcql).toEqual(dcql)
    expect(a.presentationDefinition).toBeUndefined()
    expect(b.presentationDefinition).toEqual(pex)
    expect(b.dcql).toBeUndefined()
  })
  it('requires exactly one of dcql / presentationDefinition', () => {
    expect(() => parsePresets([preset({})])).toThrow(/exactly one/)
    expect(() => parsePresets([preset({ dcql, presentationDefinition: pex })])).toThrow(/exactly one/)
  })
  it('validates each shape', () => {
    expect(() => parsePresets([preset({ dcql: { credentials: [] } })])).toThrow(/dcql/)
    expect(() => parsePresets([preset({ presentationDefinition: { input_descriptors: [] } })])).toThrow(/presentationDefinition/)
    expect(() => parsePresets([preset({ presentationDefinition: dcql })])).toThrow(/presentationDefinition/)
  })
})

describe('loadConfig', () => {
  it('ALLOW_CUSTOM_REQUESTS is off unless set', () => {
    expect(loadConfig({}, io).allowCustomRequests).toBe(false)
    expect(loadConfig({ ALLOW_CUSTOM_REQUESTS: 'true' }, io).allowCustomRequests).toBe(true)
  })
  it('QR_URL_ALLOWLIST is empty by default and parsed as a list', () => {
    expect(loadConfig({}, io).qrAllowlist).toEqual([])
    expect(loadConfig({ QR_URL_ALLOWLIST: 'wallet.example.org' }, io).qrAllowlist).toEqual(['wallet.example.org'])
  })
  it('OAuth needs token URL, client id and secret together; none = no OAuth', () => {
    expect(loadConfig({}, io).oid4vcOAuth).toBeNull()
    expect(() => loadConfig({ OID4VC_TOKEN_URL: 'https://kc/token', OID4VC_CLIENT_ID: 'c' }, io)).toThrow(/CLIENT_SECRET/)
    const cfg = loadConfig({ OID4VC_TOKEN_URL: 'https://kc/token', OID4VC_CLIENT_ID: 'c', OID4VC_CLIENT_SECRET: 's', OID4VC_SCOPE: 'vp' }, io)
    expect(cfg.oid4vcOAuth).toEqual({ tokenUrl: 'https://kc/token', clientId: 'c', clientSecret: 's', scope: 'vp' })
  })
  it('never exposes tokens, secrets or upstream URLs in the public config', () => {
    const cfg = loadConfig(
      {
        CREDENTIALS_BASE_URL: 'http://credentials.internal',
        OID4VC_BASE_URL: 'http://oid4vc.internal',
        OID4VC_TOKEN: 'static-token',
        OID4VC_TOKEN_URL: 'https://kc.internal/token',
        OID4VC_CLIENT_ID: 'client-id-value',
        OID4VC_CLIENT_SECRET: 'client-secret-value',
      },
      io,
    )
    const json = JSON.stringify(publicConfig(cfg))
    for (const secret of ['static-token', 'kc.internal', 'client-id-value', 'client-secret-value', 'internal']) expect(json).not.toContain(secret)
  })
  it('schema builder: off without SCHEMA_BASE_URL; allowlist is a comma list; secrets stay out of the public config', () => {
    expect(publicConfig(loadConfig({}, io)).schemaBuilder).toBe(false)
    const cfg = loadConfig({ SCHEMA_BASE_URL: 'http://schemas.internal:3333/', SCHEMA_TOKEN: 'schema-secret', SCHEMA_URL_ALLOWLIST: 'a.example.org, *.b.example.org' }, io)
    expect(cfg.schemaBaseUrl).toBe('http://schemas.internal:3333')
    expect(cfg.schemaAllowlist).toEqual(['a.example.org', '*.b.example.org'])
    const json = JSON.stringify(publicConfig(cfg))
    expect(publicConfig(cfg).schemaBuilder).toBe(true)
    for (const secret of ['schema-secret', 'schemas.internal', 'a.example.org']) expect(json).not.toContain(secret)
  })
})

describe('age schema', () => {
  const withSchemas = { SCHEMA_BASE_URL: 'http://schemas.internal:3333' }
  it('is off by default and when the schema service is not configured', () => {
    expect(publicConfig(loadConfig(withSchemas, io)).ageSchemaId).toBeNull()
    expect(publicConfig(loadConfig({ AGE_SCHEMA_ID: 'did:schema:age' }, io)).ageSchemaId).toBeNull()
  })
  it('comes from AGE_SCHEMA_ID, or from age.schemaId in the config file; the variable wins', () => {
    expect(publicConfig(loadConfig({ ...withSchemas, AGE_SCHEMA_ID: ' did:schema:env ' }, io)).ageSchemaId).toBe('did:schema:env')
    const file = { baseDir: '/x', readText: (p: string) => (p.endsWith('verifier.config.json') ? JSON.stringify({ age: { schemaId: 'did:schema:file' } }) : null) }
    expect(publicConfig(loadConfig(withSchemas, file)).ageSchemaId).toBe('did:schema:file')
    expect(publicConfig(loadConfig({ ...withSchemas, AGE_SCHEMA_ID: 'did:schema:env' }, file)).ageSchemaId).toBe('did:schema:env')
  })
})

describe('vpFormatsFor', () => {
  it('gives only what a request for one format needs', () => {
    expect(Object.keys(vpFormatsFor('ldp_vc'))).toEqual(['ldp_vc', 'ldp_vp'])
    expect(Object.keys(vpFormatsFor('jwt_vc_json'))).toEqual(['jwt_vc_json', 'jwt_vp'])
    expect(Object.keys(vpFormatsFor('vc+sd-jwt'))).toEqual(['vc+sd-jwt'])
    expect(vpFormatsFor('vc+sd-jwt')['vc+sd-jwt']).toEqual(DEFAULT_VP_FORMATS['vc+sd-jwt'])
  })
  it('falls back to the whole list for an unknown format', () => {
    expect(vpFormatsFor('nope')).toEqual(DEFAULT_VP_FORMATS)
    expect(vpFormatsFor(undefined)).toEqual(DEFAULT_VP_FORMATS)
  })
})
