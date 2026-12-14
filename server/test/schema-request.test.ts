import { describe, expect, it } from 'vitest'
import {
  SchemaError,
  buildDcql,
  buildPresentationDefinition,
  classifyFormat,
  classifySchemaUrl,
  normalizeSchema,
  slug,
  toResolved,
  toSummaries,
  type SchemaConfig,
  type SchemaDef,
} from '../src/schema-request.js'
import { DEFAULT_VP_FORMATS } from '../src/config.js'
import { SsrfError } from '../src/ssrf.js'
import { oid4vciEntry } from './helpers.js'

const def = (over: Partial<SchemaDef> = {}): SchemaDef => ({ ...normalizeSchema(oid4vciEntry)!, ...over })
const code = (fn: () => unknown): unknown => {
  try {
    fn()
  } catch (e) {
    return e instanceof SchemaError || e instanceof SsrfError ? e.code : 'other'
  }
  return null
}

describe('normalizeSchema / toResolved', () => {
  it('maps an oid4vci-configs entry: display name, vct, formats with reasons, top-level fields', () => {
    expect(toResolved(normalizeSchema(oid4vciEntry)!)).toEqual({
      id: 'did:schema:1f2e3d4c',
      name: 'University Degree',
      vct: 'https://example.org/vct/university-degree',
      formats: [
        { format: 'vc+sd-jwt', requestable: true, fieldSelection: true },
        { format: 'jwt_vc_json', requestable: true, fieldSelection: false },
        { format: 'ldp_vc', requestable: true, fieldSelection: false },
        { format: 'mso_mdoc', requestable: false, fieldSelection: false, reason: 'MDOC_UNSUPPORTED' },
      ],
      fields: [
        { name: 'name', type: 'string', required: true },
        { name: 'degree', type: 'string', required: true },
        { name: 'gpa', type: 'number', required: false },
        { name: 'address', type: 'object', required: false },
        { name: 'courses', type: 'array', required: false },
        { name: 'nickname', type: 'string', required: false },
      ],
    })
  })

  it('never returns the raw schema', () => {
    const json = JSON.stringify(toResolved(normalizeSchema(oid4vciEntry)!))
    expect(json).not.toContain('author')
    expect(json).not.toContain('$id')
    expect(json).not.toContain('city')
  })

  it('is lenient: no display falls back to name, a record from GET /credential-schema/:id has no vct or formats', () => {
    const record = [
      { schema: { id: 'did:schema:old', version: '1.0.0', name: 'Old', schema: { properties: { a: { type: 'string' } } } } },
      { schema: { id: 'did:schema:old', version: '1.2.0', name: 'New', schema: { properties: { b: { type: 'string' } }, required: ['b'] } } },
    ]
    const d = normalizeSchema(record)!
    expect(d).toEqual({ id: 'did:schema:old', name: 'New', typeName: 'New', vct: null, formats: [], fields: [{ name: 'b', type: 'string', required: true }] })
    expect(normalizeSchema({ schemaId: 's1', name: 'S', formats: ['dc+sd-jwt'], vct: 'v' })).toMatchObject({ name: 'S', fields: [] })
    expect(normalizeSchema({})).toBeNull()
    expect(normalizeSchema('x')).toBeNull()
  })

  it('lists summaries and skips unreadable entries', () => {
    expect(toSummaries([oid4vciEntry, 7])).toEqual([
      { id: 'did:schema:1f2e3d4c', name: 'University Degree', vct: oid4vciEntry.vct, formats: oid4vciEntry.formats },
    ])
    expect(code(() => toSummaries({}))).toBe('SCHEMA_UPSTREAM_ERROR')
  })
})

describe('classifyFormat', () => {
  it('SD-JWT formats get field selection, the other W3C/JWT/LD formats are requested whole, mdoc is blocked', () => {
    for (const f of ['vc+sd-jwt', 'dc+sd-jwt']) expect(classifyFormat(f)).toEqual({ format: f, requestable: true, fieldSelection: true })
    for (const f of ['jwt_vc_json', 'jwt_vc_json-ld', 'ldp_vc']) {
      expect(classifyFormat(f)).toEqual({ format: f, requestable: true, fieldSelection: false })
    }
    expect(classifyFormat('mso_mdoc')).toEqual({ format: 'mso_mdoc', requestable: false, fieldSelection: false, reason: 'MDOC_UNSUPPORTED' })
    expect(classifyFormat('something_new')).toEqual({ format: 'something_new', requestable: false, fieldSelection: false, reason: 'UNKNOWN_FORMAT' })
  })
})

describe('buildDcql', () => {
  it('has the exact DCQL shape', () => {
    expect(buildDcql(def(), 'vc+sd-jwt', ['gpa'])).toEqual({
      credentials: [
        {
          id: 'university_degree',
          format: 'vc+sd-jwt',
          meta: { vct_values: ['https://example.org/vct/university-degree'] },
          claims: [{ path: ['name'] }, { path: ['degree'] }, { path: ['gpa'] }],
        },
      ],
    })
  })

  it('forces required fields in, whatever was sent', () => {
    const claims = (buildDcql(def(), 'vc+sd-jwt', ['courses']).credentials[0] as { claims: { path: string[] }[] }).claims
    expect(claims.map((c) => c.path[0])).toEqual(['name', 'degree', 'courses'])
  })

  it('offers a nested property as one path [name]', () => {
    const claims = (buildDcql(def(), 'vc+sd-jwt', ['address']).credentials[0] as { claims: unknown[] }).claims
    expect(claims).toContainEqual({ path: ['address'] })
    expect(claims).not.toContainEqual({ path: ['address', 'city'] })
  })

  it('rejects an unknown field, including inherited names', () => {
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', ['name', 'ssn']))).toBe('UNKNOWN_FIELD')
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', ['__proto__']))).toBe('UNKNOWN_FIELD')
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', ['constructor']))).toBe('UNKNOWN_FIELD')
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', [{ path: ['x'] }]))).toBe('UNKNOWN_FIELD')
  })

  it('rejects an empty or missing selection', () => {
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', []))).toBe('NO_FIELDS')
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', undefined))).toBe('NO_FIELDS')
    expect(code(() => buildDcql(def(), 'vc+sd-jwt', 'name'))).toBe('NO_FIELDS')
  })

  it('blocks mdoc, unknown and undeclared formats', () => {
    for (const f of ['mso_mdoc', 'dc+sd-jwt', 'jwt_vc_json-ld', 7, undefined]) {
      expect(code(() => buildDcql(def(), f, ['name']))).toBe('FORMAT_NOT_REQUESTABLE')
    }
    expect(code(() => buildDcql(def({ formats: ['x_new'] }), 'x_new', []))).toBe('NO_REQUESTABLE_FORMAT')
  })

  it('rejects a schema with no requestable format', () => {
    expect(code(() => buildDcql(def({ formats: ['mso_mdoc'] }), 'mso_mdoc', []))).toBe('NO_REQUESTABLE_FORMAT')
    expect(code(() => buildDcql(def({ formats: [] }), 'vc+sd-jwt', ['name']))).toBe('NO_REQUESTABLE_FORMAT')
  })

  it('requests a non-SD format whole: type_values, no claims, fields optional', () => {
    for (const f of ['ldp_vc', 'jwt_vc_json']) {
      const expected = { credentials: [{ id: 'university_degree', format: f, meta: { type_values: [['VerifiableCredential', 'UniversityDegree']] } }] }
      expect(buildDcql(def(), f, [])).toEqual(expected)
      expect(buildDcql(def(), f, undefined)).toEqual(expected)
      expect(buildDcql(def(), f, [])).not.toHaveProperty('credentials.0.claims')
    }
  })

  it('rejects fields for a non-SD format', () => {
    for (const fields of [['name'], ['ssn'], 'name', {}, null]) {
      expect(code(() => buildDcql(def(), 'ldp_vc', fields))).toBe('FIELDS_NOT_ALLOWED')
    }
  })

  it('NO_VCT only applies to SD-JWT formats', () => {
    expect(code(() => buildDcql(def({ vct: null }), 'vc+sd-jwt', ['name']))).toBe('NO_VCT')
    expect(code(() => buildDcql(def({ vct: null }), 'ldp_vc', []))).toBeNull()
  })

  it('falls back to the format alone when the schema has no name to match on', () => {
    expect(buildDcql(def({ typeName: null }), 'jwt_vc_json', [])).toEqual({ credentials: [{ id: 'university_degree', format: 'jwt_vc_json' }] })
  })

  it('switching format changes only `format`', () => {
    const d = def({ formats: ['vc+sd-jwt', 'dc+sd-jwt'] })
    const a = buildDcql(d, 'vc+sd-jwt', ['gpa']).credentials[0] as Record<string, unknown>
    const b = buildDcql(d, 'dc+sd-jwt', ['gpa']).credentials[0] as Record<string, unknown>
    expect(b.format).toBe('dc+sd-jwt')
    expect({ ...b, format: a.format }).toEqual(a)
  })

  it('builds a valid DCQL id from the name, else the schema id', () => {
    expect(slug('University Degree (2024)!')).toBe('university_degree_2024')
    expect(slug('did:schema:1f2e')).toBe('did_schema_1f2e')
    expect(slug('###')).toBe('credential')
    expect(slug('a'.repeat(100))).toHaveLength(64)
  })
})

describe('classifySchemaUrl', () => {
  const cfg: SchemaConfig = {
    schemaBaseUrl: 'https://schemas.example.org',
    schemaToken: 'secret',
    schemaAllowlist: ['trusted.example.com', '*.partners.example.net'],
    allowPrivateNets: false,
    fetchTimeoutMs: 1000,
    maxFetchBytes: 1000,
  }

  it('resolves a URL on the schema service by id, so the token only goes to its own id route', () => {
    expect(classifySchemaUrl('https://schemas.example.org/credential-schema/did:schema:1f2e', cfg)).toEqual({ kind: 'id', id: 'did:schema:1f2e' })
    expect(classifySchemaUrl('https://schemas.example.org/credential-schema/did%3Aschema%3A1f2e/1.0.0', cfg)).toEqual({ kind: 'id', id: 'did:schema:1f2e' })
    expect(code(() => classifySchemaUrl('https://schemas.example.org/admin', cfg))).toBe('URL_NOT_ALLOWED')
    expect(code(() => classifySchemaUrl('https://schemas.example.org/credential-schema/oid4vci-configs', cfg))).toBe('URL_NOT_ALLOWED')
  })

  it('honours a path prefix on SCHEMA_BASE_URL', () => {
    const c = { ...cfg, schemaBaseUrl: 'https://gw.example.org/schema' }
    expect(classifySchemaUrl('https://gw.example.org/schema/credential-schema/s1', c)).toEqual({ kind: 'id', id: 's1' })
    expect(code(() => classifySchemaUrl('https://gw.example.org/other/credential-schema/s1', c))).toBe('URL_NOT_ALLOWED')
  })

  it('accepts a foreign URL only if it is on SCHEMA_URL_ALLOWLIST', () => {
    expect(classifySchemaUrl('https://trusted.example.com/s.json', cfg)).toEqual({ kind: 'url', url: 'https://trusted.example.com/s.json' })
    expect(classifySchemaUrl('https://a.partners.example.net/s.json', cfg).kind).toBe('url')
    expect(code(() => classifySchemaUrl('https://evil.example.com/s.json', cfg))).toBe('URL_NOT_ALLOWED')
    expect(code(() => classifySchemaUrl('https://partners.example.net/s.json', cfg))).toBe('URL_NOT_ALLOWED')
    expect(code(() => classifySchemaUrl('https://169.254.169.254/latest/meta-data', cfg))).toBe('URL_NOT_ALLOWED')
  })

  it('applies the SSRF guard to an allowlisted foreign URL', () => {
    const c = { ...cfg, schemaAllowlist: ['10.0.0.5', '127.0.0.1'] }
    expect(code(() => classifySchemaUrl('https://10.0.0.5/s.json', c))).toBe('PRIVATE_ADDRESS')
    expect(code(() => classifySchemaUrl('https://127.0.0.1/s.json', c))).toBe('PRIVATE_ADDRESS')
    expect(code(() => classifySchemaUrl('http://trusted.example.com/s.json', cfg))).toBe('BAD_URL')
    expect(code(() => classifySchemaUrl('https://user:pw@trusted.example.com/s.json', cfg))).toBe('BAD_URL')
    expect(code(() => classifySchemaUrl('not a url', cfg))).toBe('BAD_URL')
    // ALLOW_PRIVATE_NETS is the development escape hatch.
    expect(classifySchemaUrl('http://10.0.0.5/s.json', { ...c, allowPrivateNets: true }).kind).toBe('url')
  })

  it('is off without SCHEMA_BASE_URL', () => {
    expect(code(() => classifySchemaUrl('https://trusted.example.com/s.json', { ...cfg, schemaBaseUrl: null }))).toBe('SCHEMA_NOT_CONFIGURED')
  })
})

describe('buildPresentationDefinition', () => {
  const descriptor = (d: ReturnType<typeof buildPresentationDefinition>) => d.input_descriptors[0] as { id: string; format: object; constraints: { fields: { path: string[]; filter?: object }[] } }

  it('SD-JWT: pins the vct and asks for the chosen claims plus every required one', () => {
    const pd = buildPresentationDefinition(def(), 'vc+sd-jwt', ['gpa'])
    expect(pd.id).toBe('university_degree')
    expect(descriptor(pd).format).toEqual({ 'vc+sd-jwt': DEFAULT_VP_FORMATS['vc+sd-jwt'] })
    expect(descriptor(pd).constraints.fields).toEqual([
      { path: ['$.vct'], filter: { type: 'string', pattern: '^https://example\\.org/vct/university-degree$' } },
      { path: ["$['name']"] },
      { path: ["$['degree']"] },
      { path: ["$['gpa']"] },
    ])
  })

  it('whole-credential formats: asks for every schema property, optional ones marked optional, both VC and VC-JWT paths (ldp_vc: VC only)', () => {
    const d = descriptor(buildPresentationDefinition(def(), 'ldp_vc', []))
    // Inji needs ldp_vc's proof_type list in the descriptor's format.
    expect(d.format).toEqual({ ldp_vc: { proof_type: expect.arrayContaining(['Ed25519Signature2020']) } })
    const fields = d.constraints.fields as { path: string[]; optional?: boolean }[]
    expect(fields.map((f) => f.path[0])).toEqual(def().fields.map((f) => `$.credentialSubject['${f.name}']`))
    expect(fields[0].path).toEqual(["$.credentialSubject['name']"])
    const jwtFields = descriptor(buildPresentationDefinition(def(), 'jwt_vc_json', [])).constraints.fields as { path: string[] }[]
    expect(jwtFields[0].path).toEqual(["$.credentialSubject['name']", "$.vc.credentialSubject['name']"])
    for (const [i, f] of def().fields.entries()) expect(fields[i].optional).toBe(f.required ? undefined : true)
  })

  it('applies the same checks as DCQL', () => {
    expect(code(() => buildPresentationDefinition(def(), 'vc+sd-jwt', ['ssn']))).toBe('UNKNOWN_FIELD')
    expect(code(() => buildPresentationDefinition(def(), 'vc+sd-jwt', []))).toBe('NO_FIELDS')
    expect(code(() => buildPresentationDefinition(def(), 'ldp_vc', ['name']))).toBe('FIELDS_NOT_ALLOWED')
    expect(code(() => buildPresentationDefinition(def({ vct: null }), 'vc+sd-jwt', ['name']))).toBe('NO_VCT')
    expect(code(() => buildPresentationDefinition(def(), 'mso_mdoc', []))).toBe('FORMAT_NOT_REQUESTABLE')
  })
})
