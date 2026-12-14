import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify'
import fastifyStatic from '@fastify/static'
import { DEFAULT_VP_FORMATS, isDcql, isPresentationDefinition, publicConfig, vpFormatsFor, type Config } from './config.js'
import { decodeCredential } from './credential.js'
import { createTokenProvider } from './oauth.js'
import { failureResult, isCoreVerifyShape, mapDirectVerify, mapPresentationStatus, type MapOptions } from './result.js'
import { SchemaError, buildSchemaQuery, listSchemas, loadSchema, toResolved } from './schema-request.js'
import { SsrfError, fetchText, type SsrfCode } from './ssrf.js'
import type { SchemaErrorCode } from './types.js'
import { UpstreamError, getJson, postJson } from './upstream.js'

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const SSRF_STATUS: Record<SsrfCode, number> = {
  BAD_URL: 400,
  URL_NOT_ALLOWED: 403,
  PRIVATE_ADDRESS: 403,
  TOO_LARGE: 413,
  TIMEOUT: 504,
  FETCH_FAILED: 502,
}

const SCHEMA_STATUS: Record<SchemaErrorCode, number> = {
  SCHEMA_NOT_CONFIGURED: 503,
  BAD_SCHEMA_REF: 400,
  SCHEMA_NOT_FOUND: 404,
  SCHEMA_UPSTREAM_ERROR: 502,
  NO_VCT: 422,
  NO_REQUESTABLE_FORMAT: 422,
  FORMAT_NOT_REQUESTABLE: 422,
  UNKNOWN_FIELD: 422,
  NO_FIELDS: 422,
  FIELDS_NOT_ALLOWED: 422,
}

// A transaction id is a UUID from oid4vc-service; reject anything else before it goes in a URL.
const TXN_ID = /^[A-Za-z0-9-]{8,64}$/

// One QR code holds at most 2331 bytes (level M). A request with many fields (PEX lists every one)
// is longer, so such a link is swapped for one that points at the request object core serves at
// request_uri. Short links are left as core made them.
const QR_MAX_BYTES = 2331
function shortLink(link: string, requestUri: unknown): string {
  if (Buffer.byteLength(link) <= QR_MAX_BYTES || typeof requestUri !== 'string') return link
  try {
    const clientId = new URL(link).searchParams.get('client_id')
    return clientId ? `openid4vp://authorize?${new URLSearchParams({ client_id: clientId, request_uri: requestUri })}` : link
  } catch {
    return link
  }
}

export async function buildApp(cfg: Config): Promise<FastifyInstance> {
  // Request logging is done below with method, route, status and duration only. Fastify's own
  // request/response logging is off so no URL, header or body ever reaches the logs.
  const app = Fastify({
    logger: { level: cfg.logLevel },
    disableRequestLogging: true,
    bodyLimit: cfg.bodyLimit,
  })

  // Bearer auth for oid4vc-service: OAuth2 client credentials, else a static token, else none.
  const oid4vcAuth = createTokenProvider({ oauth: cfg.oid4vcOAuth, staticToken: cfg.oid4vcToken, timeoutMs: cfg.fetchTimeoutMs })

  const mapOptions = (): MapOptions => ({ nowMs: Date.now(), skewSeconds: cfg.clockSkewSeconds, trusted: cfg.trusted })

  app.addHook('onSend', (req, reply, payload, done) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    reply.header('x-frame-options', 'DENY')
    reply.header(
      'content-security-policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    reply.header('permissions-policy', 'camera=(self), microphone=(), geolocation=()')
    if (req.url.startsWith('/api/')) {
      reply.header('cache-control', 'no-store')
      reply.header('pragma', 'no-cache')
    }
    done(null, payload)
  })

  app.addHook('onResponse', (req, reply, done) => {
    req.log.info(
      { method: req.method, route: req.routeOptions?.url ?? 'unmatched', status: reply.statusCode, ms: Math.round(reply.elapsedTime) },
      'request',
    )
    done()
  })

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500
    // Only the error code is logged: messages can echo input.
    req.log.warn({ method: req.method, route: req.routeOptions?.url ?? 'unmatched', status, code: err.code }, 'request error')
    void reply.code(status).send({ error: status === 413 ? 'PAYLOAD_TOO_LARGE' : status < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR' })
  })

  app.get('/api/health', () => ({ status: 'ok' }))

  app.get('/api/config', () => publicConfig(cfg))

  // Answer a schema-builder failure with its stable code; anything unexpected is a 500.
  const schemaFail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof SchemaError) return reply.code(SCHEMA_STATUS[e.code]).send({ error: e.code })
    if (e instanceof SsrfError) return reply.code(SSRF_STATUS[e.code]).send({ error: e.code })
    throw e
  }

  // "Build request": schemas the user may pick from, and one schema resolved to its formats and fields.
  // ?service=<url> lists another schema service the user added (SSRF-guarded, see schemaService).
  app.get('/api/schemas', async (req, reply) => {
    try {
      const { service } = req.query as { service?: unknown }
      return await listSchemas(cfg, service)
    } catch (e) {
      return schemaFail(reply, e)
    }
  })

  app.post('/api/schemas/resolve', async (req, reply) => {
    try {
      return toResolved(await loadSchema(cfg, req.body))
    } catch (e) {
      return schemaFail(reply, e)
    }
  })

  // Direct verification of a pasted / uploaded / QR-decoded credential.
  app.post('/api/verify', async (req, reply) => {
    const body = isObj(req.body) ? req.body : null
    const credential = body?.credential
    const validInput = (typeof credential === 'string' && credential.trim() !== '') || isObj(credential)
    if (!body || !validInput || (body.kind !== undefined && body.kind !== 'auto')) {
      return reply.code(400).send({ error: 'BAD_REQUEST' })
    }

    const decoded = decodeCredential(credential)
    if (!decoded) return failureResult('UNSUPPORTED_FORMAT')
    if (!cfg.credentialsBaseUrl) return reply.code(503).send(failureResult('UPSTREAM_ERROR', 'CREDENTIALS_BASE_URL is not configured'))

    try {
      const res = await postJson(
        `${cfg.credentialsBaseUrl}/credentials/verify`,
        // No challenge or domain: a pasted or scanned credential was issued or presented with its
        // own nonce, so sending ours would fail every one. Holder binding is checked only for
        // presentations (see result.ts).
        { verifiableCredential: decoded.payload, options: {} },
        { timeoutMs: cfg.fetchTimeoutMs },
      )
      if (!isCoreVerifyShape(res.json)) return reply.code(502).send(failureResult('UPSTREAM_ERROR', `credentials-service returned HTTP ${res.status}`))
      return mapDirectVerify(res.json, decoded, mapOptions())
    } catch (e) {
      if (e instanceof UpstreamError) return reply.code(502).send(failureResult('UPSTREAM_ERROR', 'credentials-service unreachable'))
      throw e
    }
  })

  // Start an OpenID4VP presentation request from a preset (or a custom request, if enabled).
  // The request is a DCQL query or a Presentation Exchange definition, never both.
  app.post('/api/presentations', async (req, reply) => {
    const body = isObj(req.body) ? req.body : null
    if (!body) return reply.code(400).send({ error: 'BAD_REQUEST' })

    let query: Record<string, unknown>
    let clientMetadata: Record<string, unknown> = { client_name: cfg.clientName, vp_formats: DEFAULT_VP_FORMATS }
    if (typeof body.presetId === 'string') {
      const preset = cfg.presets.find((p) => p.id === body.presetId)
      if (!preset) return reply.code(404).send({ error: 'UNKNOWN_PRESET' })
      query = preset.dcql ? { dcql_query: preset.dcql } : { presentation_definition: preset.presentationDefinition }
      clientMetadata = { ...clientMetadata, ...preset.clientMetadata }
    } else if (body.schemaRequest !== undefined) {
      // Built from a schema fetched here, so it does not need ALLOW_CUSTOM_REQUESTS. A dcql or
      // presentationDefinition sent alongside is ignored.
      try {
        query = await buildSchemaQuery(cfg, body.schemaRequest)
        // Only the chosen format's vp_formats: a long field list must still fit in a QR code.
        clientMetadata = { ...clientMetadata, vp_formats: vpFormatsFor((body.schemaRequest as { format?: unknown }).format) }
      } catch (e) {
        return schemaFail(reply, e)
      }
    } else if ((body.dcql === undefined) !== (body.presentationDefinition === undefined)) {
      if (!cfg.allowCustomRequests) return reply.code(403).send({ error: 'CUSTOM_REQUESTS_DISABLED' })
      if (body.dcql !== undefined) {
        if (!isDcql(body.dcql)) return reply.code(400).send({ error: 'BAD_DCQL' })
        query = { dcql_query: body.dcql }
      } else {
        if (!isPresentationDefinition(body.presentationDefinition)) return reply.code(400).send({ error: 'BAD_PRESENTATION_DEFINITION' })
        query = { presentation_definition: body.presentationDefinition }
      }
    } else {
      return reply.code(400).send({ error: 'BAD_REQUEST' })
    }
    if (!cfg.oid4vcBaseUrl) return reply.code(503).send({ error: 'UPSTREAM_NOT_CONFIGURED' })

    try {
      const res = await oid4vcAuth.call((token) =>
        postJson(`${cfg.oid4vcBaseUrl}/vp/request`, { ...query, client_metadata: clientMetadata }, { token, timeoutMs: cfg.fetchTimeoutMs }),
      )
      const up = isObj(res.json) ? res.json : {}
      if (res.status < 200 || res.status >= 300 || typeof up.transaction_id !== 'string' || typeof up.qr_data !== 'string') {
        return reply.code(502).send({ error: 'UPSTREAM_ERROR' })
      }
      return { transactionId: up.transaction_id, link: shortLink(up.qr_data, up.request_uri), expiresIn: cfg.requestTtlSeconds }
    } catch (e) {
      if (e instanceof UpstreamError) return reply.code(502).send({ error: 'UPSTREAM_ERROR' })
      throw e
    }
  })

  // Poll a presentation. The upstream deletes the transaction after the first final read, so a
  // final result is returned here exactly once and is never cached or stored by the BFF.
  app.get<{ Params: { id: string } }>('/api/presentations/:id', async (req, reply) => {
    const { id } = req.params
    if (!TXN_ID.test(id)) return reply.code(400).send({ error: 'BAD_REQUEST' })
    if (!cfg.oid4vcBaseUrl) return reply.code(503).send({ error: 'UPSTREAM_NOT_CONFIGURED' })

    try {
      const res = await oid4vcAuth.call((token) =>
        getJson(`${cfg.oid4vcBaseUrl}/vp/status/${encodeURIComponent(id)}`, { token, timeoutMs: cfg.fetchTimeoutMs }),
      )
      // Unknown or expired. The upstream also forgets a transaction after its first final read,
      // but the client stops polling once it has a final result, so a 404 here means the request
      // expired before the wallet answered.
      if (res.status === 404) return { state: 'expired', reasons: [{ code: 'REQUEST_EXPIRED' }] }
      if (res.status < 200 || res.status >= 300) return reply.code(502).send({ error: 'UPSTREAM_ERROR' })
      return mapPresentationStatus(res.json, mapOptions())
    } catch (e) {
      if (e instanceof UpstreamError) return reply.code(502).send({ error: 'UPSTREAM_ERROR' })
      throw e
    }
  })

  // A QR that holds an https URL: fetch it server-side (SSRF-guarded) and hand back the text.
  app.post('/api/resolve-qr', async (req, reply) => {
    const url = isObj(req.body) ? req.body.url : undefined
    if (typeof url !== 'string' || !url || url.length > 2048) return reply.code(400).send({ error: 'BAD_REQUEST' })
    try {
      const credential = await fetchText(
        url,
        { allowlist: cfg.qrAllowlist, allowPrivate: cfg.allowPrivateNets },
        { timeoutMs: cfg.fetchTimeoutMs, maxBytes: cfg.maxFetchBytes },
      )
      return { credential: credential.trim() }
    } catch (e) {
      if (e instanceof SsrfError) return reply.code(SSRF_STATUS[e.code]).send({ error: e.code })
      throw e
    }
  })

  if (cfg.staticDir) {
    await app.register(fastifyStatic, { root: cfg.staticDir })
  }
  // SPA fallback: unknown non-API GETs get index.html; everything else is a JSON 404.
  app.setNotFoundHandler((req, reply) => {
    if (cfg.staticDir && req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html')
    return reply.code(404).send({ error: 'NOT_FOUND' })
  })

  return app
}
