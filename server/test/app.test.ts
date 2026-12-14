import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import { DEFAULT_VP_FORMATS, loadConfig, vpFormatsFor } from '../src/config.js'
import { jwt, oid4vciEntry } from './helpers.js'

const io = { baseDir: '/x', readText: () => null }
const env = { CREDENTIALS_BASE_URL: 'http://credentials', OID4VC_BASE_URL: 'http://oid4vc', LOG_LEVEL: 'silent' }

type Call = { url: string; method: string; headers: Headers; body: unknown }
// Upstream request bodies are JSON; the OAuth token request is form-encoded, so keep it as text.
const parseBody = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
// Replaces the global fetch; `answer` decides the response for each upstream call.
function stubFetch(answer: (c: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const call: Call = { url, method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body ? parseBody(String(init.body)) : undefined }
      calls.push(call)
      const { status = 200, json } = answer(call)
      return Promise.resolve(new Response(json === undefined ? '' : JSON.stringify(json), { status }))
    }),
  )
  return calls
}

afterEach(() => vi.unstubAllGlobals())

describe('POST /api/verify', () => {
  it('sends no challenge or domain, and reports holder binding as NOT_CHECKED without making it required', async () => {
    const calls = stubFetch(() => ({ json: { status: 'OK', checks: [{ revoked: 'OK', expired: 'OK', proof: 'OK' }] } }))
    const app = await buildApp(loadConfig(env, io))
    const credential = `${jwt({ iss: 'did:web:i.example', exp: 4102444800, vct: 'urn:x' }, { typ: 'dc+sd-jwt' })}~`
    const res = await app.inject({ method: 'POST', url: '/api/verify', payload: { credential } })
    const body = res.json()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('http://credentials/credentials/verify')
    expect(calls[0].body).toEqual({ verifiableCredential: credential, options: {} })
    expect(body.checks.holderBinding).toBe('NOT_CHECKED')
    expect(body.overall).toBe('VALID')
    await app.close()
  })
})

describe('/api/presentations', () => {
  it('sends a DCQL preset as dcql_query and a PEX preset as presentation_definition', async () => {
    const dcql = { credentials: [{ id: 'q', format: 'dc+sd-jwt' }] }
    const pex = { id: 'p', input_descriptors: [{ id: 'd' }] }
    const calls = stubFetch(() => ({ json: { transaction_id: 'abcdefgh-1', qr_data: 'openid4vp://x' } }))
    const cfg = loadConfig(env, io)
    cfg.presets = [
      { id: 'd', label: 'D', description: '', dcql },
      { id: 'p', label: 'P', description: '', presentationDefinition: pex },
    ]
    const app = await buildApp(cfg)
    await app.inject({ method: 'POST', url: '/api/presentations', payload: { presetId: 'd' } })
    await app.inject({ method: 'POST', url: '/api/presentations', payload: { presetId: 'p' } })
    expect(calls[0].body).toMatchObject({ dcql_query: dcql })
    expect(calls[0].body).not.toHaveProperty('presentation_definition')
    expect(calls[1].body).toMatchObject({ presentation_definition: pex })
    expect(calls[1].body).not.toHaveProperty('dcql_query')
    await app.close()
  })

  it('returns how long the request lives, for the countdown (REQUEST_TTL_SECONDS, default 300)', async () => {
    stubFetch(() => ({ json: { transaction_id: 'abcdefgh-1', qr_data: 'openid4vp://x' } }))
    const post = async (extra: Record<string, string> = {}) => {
      const cfg = loadConfig({ ...env, ...extra }, io)
      const app = await buildApp(cfg)
      const res = await app.inject({ method: 'POST', url: '/api/presentations', payload: { presetId: cfg.presets[0].id } })
      await app.close()
      return res.json()
    }
    expect((await post()).expiresIn).toBe(300)
    expect((await post({ REQUEST_TTL_SECONDS: '120' })).expiresIn).toBe(120)
  })

  it('swaps a link too long for a QR code for a request_uri link, and leaves a short one alone', async () => {
    const long = `openid4vp://authorize?client_id=did%3Aweb%3Av.example&request=${'e'.repeat(3000)}`
    const uri = 'https://core.example/vp/request-object/abcdefgh-1'
    const post = async (qr_data: string) => {
      stubFetch(() => ({ json: { transaction_id: 'abcdefgh-1', qr_data, request_uri: uri } }))
      const app = await buildApp(loadConfig(env, io))
      const res = await app.inject({ method: 'POST', url: '/api/presentations', payload: { presetId: loadConfig(env, io).presets[0].id } })
      await app.close()
      return res.json().link
    }
    expect(await post(long)).toBe(`openid4vp://authorize?client_id=did%3Aweb%3Av.example&request_uri=${encodeURIComponent(uri)}`)
    expect(await post('openid4vp://x?client_id=a')).toBe('openid4vp://x?client_id=a')
  })

  it('custom requests: off by default, one of the two when on', async () => {
    const calls = stubFetch(() => ({ json: { transaction_id: 'abcdefgh-1', qr_data: 'openid4vp://x' } }))
    const pex = { input_descriptors: [{ id: 'd' }] }
    const off = await buildApp(loadConfig(env, io))
    expect((await off.inject({ method: 'POST', url: '/api/presentations', payload: { presentationDefinition: pex } })).statusCode).toBe(403)
    await off.close()

    const on = await buildApp(loadConfig({ ...env, ALLOW_CUSTOM_REQUESTS: 'true' }, io))
    const post = (payload: object) => on.inject({ method: 'POST', url: '/api/presentations', payload })
    expect((await post({ presentationDefinition: pex })).statusCode).toBe(200)
    expect(calls[0].body).toMatchObject({ presentation_definition: pex })
    expect((await post({ presentationDefinition: { input_descriptors: [] } })).statusCode).toBe(400)
    expect((await post({ dcql: { credentials: [{ id: 'a' }] }, presentationDefinition: pex })).statusCode).toBe(400)
    expect((await post({})).statusCode).toBe(400)
    await on.close()
  })

  it('authenticates to oid4vc-service with a client-credentials token and retries once on 401', async () => {
    let issued = 0
    const calls = stubFetch((c) => {
      if (c.url === 'https://kc/token') return { json: { access_token: `tok${++issued}`, expires_in: 300 } }
      return c.headers.get('authorization') === 'Bearer tok2' ? { json: { status: 'pending' } } : { status: 401 }
    })
    const app = await buildApp(
      loadConfig({ ...env, OID4VC_TOKEN_URL: 'https://kc/token', OID4VC_CLIENT_ID: 'c', OID4VC_CLIENT_SECRET: 's' }, io),
    )
    const res = await app.inject({ method: 'GET', url: '/api/presentations/abcdefgh-1' })
    expect(res.json()).toEqual({ state: 'pending' })
    expect(calls.filter((c) => c.url !== 'https://kc/token').map((c) => c.headers.get('authorization'))).toEqual(['Bearer tok1', 'Bearer tok2'])
    await app.close()
  })

  it('answers state "expired" with REQUEST_EXPIRED when the upstream has no such transaction', async () => {
    stubFetch(() => ({ status: 404 }))
    const app = await buildApp(loadConfig(env, io))
    const res = await app.inject({ method: 'GET', url: '/api/presentations/abcdefgh-1' })
    expect(res.json()).toEqual({ state: 'expired', reasons: [{ code: 'REQUEST_EXPIRED' }] })
    await app.close()
  })

  it('answers state "declined" when core reports PRESENTATION_DECLINED', async () => {
    stubFetch(() => ({ json: { status: 'failed', verified: false, errorCode: 'PRESENTATION_DECLINED', error: 'access_denied' } }))
    const app = await buildApp(loadConfig(env, io))
    const res = await app.inject({ method: 'GET', url: '/api/presentations/abcdefgh-1' })
    expect(res.json()).toEqual({ state: 'declined', reasons: [{ code: 'PRESENTATION_DECLINED' }] })
    await app.close()
  })

  it("passes the wallet's decline reason through as a detail, never used for logic", async () => {
    stubFetch(() => ({
      json: { status: 'failed', verified: false, errorCode: 'PRESENTATION_DECLINED', error: 'access_denied', errorDetail: 'no matching credential' },
    }))
    const app = await buildApp(loadConfig(env, io))
    const res = await app.inject({ method: 'GET', url: '/api/presentations/abcdefgh-1' })
    expect(res.json()).toEqual({ state: 'declined', reasons: [{ code: 'PRESENTATION_DECLINED', detail: 'no matching credential' }] })
    await app.close()
  })
})

describe('schema builder', () => {
  const senv = { ...env, SCHEMA_BASE_URL: 'http://schemas:3333', SCHEMA_TOKEN: 'schema-secret' }
  const LIST = 'http://schemas:3333/credential-schema/oid4vci-configs'
  const answer = (c: Call) => (c.url === LIST ? { json: [oid4vciEntry] } : { json: { transaction_id: 'abcdefgh-1', qr_data: 'openid4vp://x' } })
  const schemaRequest = (over: Record<string, unknown> = {}) => ({
    schemaRef: { id: oid4vciEntry.schemaId },
    format: 'vc+sd-jwt',
    fields: ['gpa'],
    ...over,
  })
  const post = (app: Awaited<ReturnType<typeof buildApp>>, payload: object, url = '/api/presentations') =>
    app.inject({ method: 'POST', url, payload })

  it('is off without SCHEMA_BASE_URL', async () => {
    const calls = stubFetch(answer)
    const app = await buildApp(loadConfig(env, io))
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json().schemaBuilder).toBe(false)
    const list = await app.inject({ method: 'GET', url: '/api/schemas' })
    expect([list.statusCode, list.json()]).toEqual([503, { error: 'SCHEMA_NOT_CONFIGURED' }])
    const res = await post(app, { schemaRequest: schemaRequest() })
    expect([res.statusCode, res.json()]).toEqual([503, { error: 'SCHEMA_NOT_CONFIGURED' }])
    expect(calls).toHaveLength(0)
    await app.close()
  })

  it('GET /api/schemas lists schemas, sends the token to the schema service only, and keeps it out of /api/config', async () => {
    const calls = stubFetch(answer)
    const app = await buildApp(loadConfig(senv, io))
    const res = await app.inject({ method: 'GET', url: '/api/schemas' })
    expect(res.json()).toEqual([{ id: oid4vciEntry.schemaId, name: 'University Degree', vct: oid4vciEntry.vct, formats: oid4vciEntry.formats }])
    expect(calls[0].url).toBe(LIST)
    expect(calls[0].headers.get('authorization')).toBe('Bearer schema-secret')
    const config = await app.inject({ method: 'GET', url: '/api/config' })
    expect(config.json().schemaBuilder).toBe(true)
    for (const secret of ['schema-secret', 'schemas:3333']) expect(config.body).not.toContain(secret)
    await app.close()
  })

  it('answers TOO_LARGE when the schema list exceeds MAX_FETCH_BYTES, and 502 when the service fails', async () => {
    stubFetch(answer)
    const small = await buildApp(loadConfig({ ...senv, MAX_FETCH_BYTES: '10' }, io))
    expect((await small.inject({ method: 'GET', url: '/api/schemas' })).json()).toEqual({ error: 'TOO_LARGE' })
    await small.close()
    stubFetch(() => ({ status: 500 }))
    const down = await buildApp(loadConfig(senv, io))
    const res = await down.inject({ method: 'GET', url: '/api/schemas' })
    expect([res.statusCode, res.json()]).toEqual([502, { error: 'SCHEMA_UPSTREAM_ERROR' }])
    await down.close()
  })

  it('POST /api/schemas/resolve maps a schema by id and never returns the raw schema', async () => {
    stubFetch(answer)
    const app = await buildApp(loadConfig(senv, io))
    const res = await post(app, { id: oid4vciEntry.schemaId }, '/api/schemas/resolve')
    const body = res.json()
    expect(body.name).toBe('University Degree')
    expect(body.vct).toBe(oid4vciEntry.vct)
    expect(body.formats[0]).toEqual({ format: 'vc+sd-jwt', requestable: true, fieldSelection: true })
    expect(body.formats[2]).toEqual({ format: 'ldp_vc', requestable: true, fieldSelection: false })
    expect(body.formats[3]).toEqual({ format: 'mso_mdoc', requestable: false, fieldSelection: false, reason: 'MDOC_UNSUPPORTED' })
    expect(body.fields[0]).toEqual({ name: 'name', type: 'string', required: true })
    expect(Object.keys(body).sort()).toEqual(['fields', 'formats', 'id', 'name', 'vct'])

    expect((await post(app, { id: 'did:schema:nope' }, '/api/schemas/resolve')).json()).toEqual({ error: 'SCHEMA_NOT_FOUND' })
    for (const bad of [{}, { id: 'a', url: 'https://x.example.org/s' }, { id: 7 }, { id: '' }]) {
      expect((await post(app, bad, '/api/schemas/resolve')).json()).toEqual({ error: 'BAD_SCHEMA_REF' })
    }
    await app.close()
  })

  it('resolves a URL on the schema service by id, and applies the allowlist and SSRF guard to any other URL', async () => {
    const calls = stubFetch(answer)
    const app = await buildApp(loadConfig({ ...senv, SCHEMA_URL_ALLOWLIST: 'trusted.example.com, 10.0.0.9' }, io))
    const own = await post(app, { url: `http://schemas:3333/credential-schema/${oid4vciEntry.schemaId}` }, '/api/schemas/resolve')
    expect(own.statusCode).toBe(200)

    const before = calls.length
    const foreign = await post(app, { url: 'https://evil.example.com/s.json' }, '/api/schemas/resolve')
    expect([foreign.statusCode, foreign.json()]).toEqual([403, { error: 'URL_NOT_ALLOWED' }])
    const priv = await post(app, { url: 'https://10.0.0.9/s.json' }, '/api/schemas/resolve')
    expect([priv.statusCode, priv.json()]).toEqual([403, { error: 'PRIVATE_ADDRESS' }])
    const viaRequest = await post(app, { schemaRequest: schemaRequest({ schemaRef: { url: 'https://evil.example.com/s.json' } }) })
    expect([viaRequest.statusCode, viaRequest.json()]).toEqual([403, { error: 'URL_NOT_ALLOWED' }])
    expect(calls).toHaveLength(before)
    await app.close()
  })

  it('POST /api/presentations {schemaRequest} sends the server-built DCQL, even with custom requests off', async () => {
    const calls = stubFetch(answer)
    const cfg = loadConfig(senv, io)
    expect(cfg.allowCustomRequests).toBe(false)
    const app = await buildApp(cfg)
    // The browser's own dcql, and a hostile field list, must not reach the wallet request.
    const res = await post(app, { schemaRequest: schemaRequest({ fields: ['gpa', 'gpa'] }), dcql: { credentials: [{ id: 'evil' }] } })
    expect(res.json()).toEqual({ transactionId: 'abcdefgh-1', link: 'openid4vp://x', expiresIn: 300 })
    const vp = calls.find((c) => c.url === 'http://oid4vc/vp/request')!
    expect(vp.body).toEqual({
      dcql_query: {
        credentials: [
          {
            id: 'university_degree',
            format: 'vc+sd-jwt',
            meta: { vct_values: [oid4vciEntry.vct] },
            claims: [{ path: ['name'] }, { path: ['degree'] }, { path: ['gpa'] }],
          },
        ],
      },
      client_metadata: { client_name: cfg.clientName, vp_formats: { 'vc+sd-jwt': DEFAULT_VP_FORMATS['vc+sd-jwt'] } },
    })
    expect(vp.headers.get('authorization')).toBeNull()
    await app.close()
  })

  it('POST /api/presentations {schemaRequest, query: "pex"} sends a presentation_definition instead of dcql_query', async () => {
    const calls = stubFetch(answer)
    const app = await buildApp(loadConfig(senv, io))
    const res = await post(app, { schemaRequest: schemaRequest({ query: 'pex', fields: ['gpa'] }) })
    expect(res.statusCode).toBe(200)
    const vp = calls.find((c) => c.url === 'http://oid4vc/vp/request')!
    const body = vp.body as { dcql_query?: unknown; presentation_definition?: { id: string; input_descriptors: { constraints: { fields: unknown[] } }[] } }
    expect(body.dcql_query).toBeUndefined()
    expect(body.presentation_definition?.id).toBe('university_degree')
    expect(body.presentation_definition?.input_descriptors[0].constraints.fields).toHaveLength(4)
    // Anything but "dcql" / "pex" is refused before oid4vc-service is called.
    calls.length = 0
    expect((await post(app, { schemaRequest: schemaRequest({ query: 'sql' }) })).statusCode).toBe(400)
    expect(calls.some((c) => c.url.startsWith('http://oid4vc'))).toBe(false)
    await app.close()
  })

  it('rejects a bad schemaRequest with 422 and a stable code, and never calls oid4vc-service', async () => {
    const calls = stubFetch(answer)
    const app = await buildApp(loadConfig(senv, io))
    const cases: [Record<string, unknown>, string][] = [
      [{ format: 'mso_mdoc' }, 'FORMAT_NOT_REQUESTABLE'],
      [{ format: 'dc+sd-jwt' }, 'FORMAT_NOT_REQUESTABLE'],
      [{ format: 'ldp_vc' }, 'FIELDS_NOT_ALLOWED'],
      [{ fields: ['ssn'] }, 'UNKNOWN_FIELD'],
      [{ fields: [] }, 'NO_FIELDS'],
    ]
    for (const [over, error] of cases) {
      const res = await post(app, { schemaRequest: schemaRequest(over) })
      expect([res.statusCode, res.json()]).toEqual([422, { error }])
    }
    expect((await post(app, { schemaRequest: schemaRequest({ schemaRef: { id: 'did:schema:nope' } }) })).statusCode).toBe(404)
    expect((await post(app, { schemaRequest: 'x' })).statusCode).toBe(400)
    expect(calls.some((c) => c.url.startsWith('http://oid4vc'))).toBe(false)
    await app.close()
  })

  it('POST /api/presentations {schemaRequest} for ldp_vc / jwt_vc_json requests the whole credential, with no claims', async () => {
    const calls = stubFetch(answer)
    const app = await buildApp(loadConfig(senv, io))
    for (const format of ['ldp_vc', 'jwt_vc_json']) {
      const res = await post(app, { schemaRequest: { schemaRef: { id: oid4vciEntry.schemaId }, format, fields: [] } })
      expect(res.statusCode).toBe(200)
      const vp = calls.filter((c) => c.url === 'http://oid4vc/vp/request').pop()!
      expect(vp.body).toEqual({
        dcql_query: {
          credentials: [{ id: 'university_degree', format, meta: { type_values: [['VerifiableCredential', 'UniversityDegree']] } }],
        },
        client_metadata: { client_name: 'Sunbird RC Reference Verifier', vp_formats: vpFormatsFor(format) },
      })
    }
    // `fields` may be omitted for them.
    expect((await post(app, { schemaRequest: { schemaRef: { id: oid4vciEntry.schemaId }, format: 'ldp_vc' } })).statusCode).toBe(200)
    await app.close()
  })

  it('rejects a schema without a requestable format, and a missing vct only for SD-JWT', async () => {
    const only = (extra: Record<string, unknown>) => ({ ...oid4vciEntry, schemaId: 'did:schema:x', ...extra })
    const list = [only({ formats: ['mso_mdoc'] }), only({ schemaId: 'did:schema:nv', vct: undefined })]
    stubFetch((c) => (c.url === LIST ? { json: list } : answer(c)))
    const app = await buildApp(loadConfig(senv, io))
    const a = await post(app, { schemaRequest: schemaRequest({ schemaRef: { id: 'did:schema:x' }, format: 'mso_mdoc' }) })
    expect([a.statusCode, a.json()]).toEqual([422, { error: 'NO_REQUESTABLE_FORMAT' }])
    const b = await post(app, { schemaRequest: schemaRequest({ schemaRef: { id: 'did:schema:nv' } }) })
    expect([b.statusCode, b.json()]).toEqual([422, { error: 'NO_VCT' }])
    const c = await post(app, { schemaRequest: schemaRequest({ schemaRef: { id: 'did:schema:nv' }, format: 'jwt_vc_json', fields: [] }) })
    expect(c.statusCode).toBe(200)
    await app.close()
  })
})
