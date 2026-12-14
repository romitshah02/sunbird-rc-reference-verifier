import { DEFAULT_VP_FORMATS, type Config, type Dcql, type PresentationDefinition } from './config.js'
import { stripTrailingSlashes } from './slashes.js'
import { SsrfError, checkUrl, fetchText } from './ssrf.js'
import type { ResolvedSchema, SchemaErrorCode, SchemaFormat, SchemaField, SchemaSummary } from './types.js'
import { UpstreamError, UpstreamTooLarge, getJson } from './upstream.js'

// "Build request": an OpenID4VP DCQL query (or a Presentation Exchange definition, for wallets such
// as Inji) built from a credential schema, with the user picking the fields. The browser only names a schema and the choices; the schema is fetched and
// re-resolved here on every request, so nothing the browser sends is trusted.

export class SchemaError extends Error {
  code: SchemaErrorCode
  constructor(code: SchemaErrorCode) {
    super(code)
    this.code = code
  }
}

export type SchemaConfig = Pick<
  Config,
  'schemaBaseUrl' | 'schemaToken' | 'schemaAllowlist' | 'allowPrivateNets' | 'fetchTimeoutMs' | 'maxFetchBytes'
>

// A schema reduced to what the builder needs.
export interface SchemaDef {
  id: string
  name: string
  // The schema's own name: issued ldp_vc / jwt_vc_json credentials carry it as their second type
  // (['VerifiableCredential', schemaName]). Null if the payload has none.
  typeName: string | null
  vct: string | null
  formats: string[]
  fields: SchemaField[]
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))] : [])

// --- Formats ---------------------------------------------------------------------------------

// Only the SD-JWT formats let the wallet disclose a subset of claims, so only they get field
// selection. The W3C/JWT/LD formats are requested whole. mso_mdoc would need namespaces in the
// claim paths, which this builder does not do yet.
const SELECTIVE = new Set(['vc+sd-jwt', 'dc+sd-jwt'])
const WHOLE = new Set(['ldp_vc', 'jwt_vc_json', 'jwt_vc_json-ld'])

export function classifyFormat(format: string): SchemaFormat {
  if (SELECTIVE.has(format)) return { format, requestable: true, fieldSelection: true }
  if (WHOLE.has(format)) return { format, requestable: true, fieldSelection: false }
  return { format, requestable: false, fieldSelection: false, reason: format === 'mso_mdoc' ? 'MDOC_UNSUPPORTED' : 'UNKNOWN_FORMAT' }
}

// --- Schema payload -> SchemaDef -------------------------------------------------------------

const versionOf = (e: Record<string, unknown>): number[] => {
  const v = str(e.version) ?? (isObj(e.schema) ? str(e.schema.version) : null) ?? ''
  return [0, 1, 2].map((i) => Number.parseInt(v.split('.')[i] ?? '', 10) || 0)
}

// Several versions of one schema: the highest version wins.
function latest(entries: Record<string, unknown>[]): Record<string, unknown> | null {
  let best: Record<string, unknown> | null = null
  for (const e of entries) {
    if (!best) best = e
    else {
      const a = versionOf(e)
      const b = versionOf(best)
      const i = [0, 1, 2].find((k) => a[k] !== b[k])
      if (i !== undefined && a[i] > b[i]) best = e
    }
  }
  return best
}

const typeOf = (p: unknown): string => {
  if (!isObj(p)) return 'unknown'
  if (typeof p.type === 'string') return p.type
  if (Array.isArray(p.type)) return strings(p.type).filter((t) => t !== 'null').join('|') || 'unknown'
  return 'unknown'
}

/**
 * Reads one schema out of a payload from the schema service. Lenient about missing fields.
 *
 * Shapes accepted (all from credential-schema service):
 *  - an entry of GET /credential-schema/oid4vci-configs:
 *    {schemaId, name, vct, formats, display, schema: <JSON schema>, ...}
 *  - a record of GET /credential-schema/:id: {schema: {id, name, schema: <JSON schema>}, ...}
 *    (carries no vct or formats, so it can be listed but not requested)
 *  - an array of either (the latest version is used)
 */
export function normalizeSchema(raw: unknown): SchemaDef | null {
  const entry = Array.isArray(raw) ? latest(raw.filter(isObj)) : raw
  if (!isObj(entry)) return null
  const inner = isObj(entry.schema) ? entry.schema : {}
  // In the record shape `schema` is a wrapper {id, name, schema}; in the oid4vci shape it is the JSON schema.
  const wrapped = !isObj(inner.properties) && isObj(inner.schema)
  const jsonSchema = wrapped ? (inner.schema as Record<string, unknown>) : inner
  const cfg = isObj(entry.oid4vciConfig) ? entry.oid4vciConfig : {}

  const id = str(entry.schemaId) ?? (wrapped ? str(inner.id) : null) ?? str(entry.id)
  const display = Array.isArray(entry.display) ? entry.display : Array.isArray(cfg.display) ? cfg.display : []
  const typeName = str(entry.name) ?? (wrapped ? str(inner.name) : null)
  const name = (isObj(display[0]) ? str(display[0].name) : null) ?? typeName ?? id
  if (!id || !name) return null

  const props = isObj(jsonSchema.properties) ? jsonSchema.properties : {}
  const required = new Set(strings(jsonSchema.required))
  return {
    id,
    name,
    typeName,
    vct: str(entry.vct) ?? str(cfg.vct),
    formats: strings(entry.formats ?? cfg.oid4vciFormats),
    // Top level only: a nested object/array property is one field, requested as [name].
    fields: Object.keys(props).map((n) => ({ name: n, type: typeOf(props[n]), required: required.has(n) })),
  }
}

export function toResolved(def: SchemaDef): ResolvedSchema {
  return { id: def.id, name: def.name, vct: def.vct, formats: def.formats.map(classifyFormat), fields: def.fields }
}

export function toSummaries(raw: unknown): SchemaSummary[] {
  if (!Array.isArray(raw)) throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
  return raw.flatMap((e) => {
    const d = normalizeSchema(e)
    return d ? [{ id: d.id, name: d.name, vct: d.vct, formats: d.formats }] : []
  })
}

// --- DCQL ------------------------------------------------------------------------------------

// DCQL ids may only hold letters, digits, "_" and "-".
export const slug = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'credential'

/**
 * Checks the choices against the schema and says what to ask for. Pure: every rule is enforced
 * here, so neither query ever contains anything but a path taken from the schema's own properties.
 *
 *  - SD-JWT formats (field selection): needs a vct; `fields` must be non-empty and known; every
 *    required field is added, whatever was sent.
 *  - ldp_vc / jwt_vc_json / jwt_vc_json-ld (whole credential): `fields` must be empty or omitted.
 */
function plan(def: SchemaDef, format: unknown, fields: unknown) {
  const formats = def.formats.map(classifyFormat)
  if (!formats.some((f) => f.requestable)) throw new SchemaError('NO_REQUESTABLE_FORMAT')
  const chosen = formats.find((f) => f.requestable && f.format === format)
  if (!chosen) throw new SchemaError('FORMAT_NOT_REQUESTABLE')
  const id = slug(def.name || def.id)

  if (!chosen.fieldSelection) {
    if (fields !== undefined && !(Array.isArray(fields) && fields.length === 0)) throw new SchemaError('FIELDS_NOT_ALLOWED')
    return { id, format: chosen.format, whole: true, vct: null, wanted: [] as SchemaField[] }
  }

  if (!def.vct) throw new SchemaError('NO_VCT')
  if (!Array.isArray(fields) || fields.length === 0) throw new SchemaError('NO_FIELDS')
  const known = new Set(def.fields.map((f) => f.name))
  if (!fields.every((f): f is string => typeof f === 'string' && known.has(f))) throw new SchemaError('UNKNOWN_FIELD')
  const wanted = new Set<string>(fields)
  // Schema order, so the query is deterministic.
  return { id, format: chosen.format, whole: false, vct: def.vct, wanted: def.fields.filter((f) => f.required || wanted.has(f.name)) }
}

/**
 * The DCQL query for a schema in `format`. SD-JWT: {path: [field]} claims. Whole-credential
 * formats: no claims; core (dcql.service.ts) matches them by meta.type_values against the
 * credential's types, which at issuance are ['VerifiableCredential', <schema name>].
 */
export function buildDcql(def: SchemaDef, format: unknown, fields: unknown): Dcql {
  const p = plan(def, format, fields)
  if (p.whole) {
    // Without a schema name there is nothing to match on; fall back to the format alone.
    const meta = def.typeName ? { meta: { type_values: [['VerifiableCredential', def.typeName]] } } : {}
    return { credentials: [{ id: p.id, format: p.format, ...meta }] }
  }
  return { credentials: [{ id: p.id, format: p.format, meta: { vct_values: [p.vct] }, claims: p.wanted.map((f) => ({ path: [f.name] })) }] }
}

// Regex that matches exactly `s`.
const exactly = (s: string) => `^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`

// JSONPath bracket form: safe for any property name core's path parser accepts.
const bracket = (name: string) => `['${name}']`

/**
 * The Presentation Exchange definition for the same choices. PE cannot match on a credential type,
 * so a credential is pinned by what it holds: SD-JWT by `$.vct` (a `pattern` filter, which wallets such as Inji require) and the chosen claims; a
 * whole-credential format by every schema property (the wallet's consent screen lists them), the
 * non-required ones marked `optional`. Both the W3C VC and the VC-JWT path shapes are given, except for ldp_vc, which has only the first.
 * The descriptor's `format` carries the stack's proof types / algs (DEFAULT_VP_FORMATS): Inji
 * reads `format.ldp_vc.proof_type` and `format['vc+sd-jwt']['sd-jwt_alg_values']` and fails
 * or finds no match without them.
 */
export function buildPresentationDefinition(def: SchemaDef, format: unknown, fields: unknown): PresentationDefinition {
  const p = plan(def, format, fields)
  // ldp_vc has no `vc` wrapper, so its twin path would only lengthen the wallet link (and the QR code).
  const subject = (name: string) => [`$.credentialSubject${bracket(name)}`, ...(p.format === 'ldp_vc' ? [] : [`$.vc.credentialSubject${bracket(name)}`])]
  const constraints = p.whole
    ? def.fields.map((f) => ({ path: subject(f.name), ...(f.required ? {} : { optional: true }) }))
    : [{ path: ['$.vct'], filter: { type: 'string', pattern: exactly(p.vct!) } }, ...p.wanted.map((f) => ({ path: [`$${bracket(f.name)}`] }))]
  return {
    id: p.id,
    input_descriptors: [{ id: p.id, name: def.name, purpose: 'Verify a credential held in the wallet.', format: { [p.format]: (DEFAULT_VP_FORMATS as Record<string, unknown>)[p.format] ?? {} }, constraints: { fields: constraints } }],
  }
}

// --- Fetching --------------------------------------------------------------------------------

export type SchemaTarget = { kind: 'id'; id: string } | { kind: 'url'; url: string }

/**
 * Decides how a user-supplied schema URL is fetched. The schema service itself (same origin as
 * SCHEMA_BASE_URL) is only reached through its own id route, so SCHEMA_TOKEN never goes to a path
 * the user chose. Any other URL must pass the SSRF guard with SCHEMA_URL_ALLOWLIST (plus the
 * schema service's host); it is fetched without credentials.
 */
export function classifySchemaUrl(raw: string, cfg: SchemaConfig): SchemaTarget {
  if (!cfg.schemaBaseUrl) throw new SchemaError('SCHEMA_NOT_CONFIGURED')
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new SsrfError('BAD_URL')
  }
  const base = new URL(cfg.schemaBaseUrl)
  if (u.origin === base.origin) {
    const prefix = stripTrailingSlashes(base.pathname)
    const m = u.pathname.startsWith(prefix) ? /^\/credential-schema\/([^/]+)(?:\/[^/]+)?\/?$/.exec(u.pathname.slice(prefix.length)) : null
    if (!m || m[1] === 'oid4vci-configs') throw new SsrfError('URL_NOT_ALLOWED')
    try {
      return { kind: 'id', id: decodeURIComponent(m[1]) }
    } catch {
      throw new SsrfError('BAD_URL')
    }
  }
  const checked = checkUrl(raw, { allowlist: [base.hostname, ...cfg.schemaAllowlist], allowPrivate: cfg.allowPrivateNets })
  return { kind: 'url', url: checked.toString() }
}

/** A schema service to read: the configured one, or one the user added in the UI. */
export interface SchemaService {
  cfg: SchemaConfig
  /** User-added: fetched through the SSRF guard and never with SCHEMA_TOKEN. */
  guarded: boolean
}

/**
 * Which schema service a request reads. No `service` means the configured SCHEMA_BASE_URL. A
 * service added in the UI must pass the SSRF guard with SCHEMA_URL_ALLOWLIST (plus the configured
 * host; "*" allows any public host, private addresses stay refused) and is fetched without the token.
 */
export function schemaService(cfg: SchemaConfig, service: unknown): SchemaService {
  if (!cfg.schemaBaseUrl) throw new SchemaError('SCHEMA_NOT_CONFIGURED')
  if (service === undefined) return { cfg, guarded: false }
  if (typeof service !== 'string' || !service.trim() || service.length > 2048) throw new SchemaError('BAD_SCHEMA_REF')
  let u: URL
  try {
    u = new URL(service.trim())
  } catch {
    throw new SsrfError('BAD_URL')
  }
  const base = new URL(cfg.schemaBaseUrl)
  const rootOf = (x: URL) => x.origin + stripTrailingSlashes(x.pathname)
  // The configured service itself needs no guard (it may legitimately be http or private).
  if (rootOf(u) === rootOf(base)) return { cfg, guarded: false }
  checkUrl(service.trim(), { allowlist: [base.hostname, ...cfg.schemaAllowlist], allowPrivate: cfg.allowPrivateNets })
  return { cfg: { ...cfg, schemaBaseUrl: rootOf(u), schemaToken: null }, guarded: true }
}

async function fetchList({ cfg, guarded }: SchemaService): Promise<unknown[]> {
  const base = cfg.schemaBaseUrl
  if (!base) throw new SchemaError('SCHEMA_NOT_CONFIGURED')
  const url = `${base}/credential-schema/oid4vci-configs`
  try {
    let json: unknown
    if (guarded) {
      // DNS is checked again at connect time; the response is parsed here, nothing is forwarded raw.
      const policy = { allowlist: [new URL(base).hostname, ...cfg.schemaAllowlist], allowPrivate: cfg.allowPrivateNets }
      json = JSON.parse(await fetchText(url, policy, { timeoutMs: cfg.fetchTimeoutMs, maxBytes: cfg.maxFetchBytes }))
    } else {
      const res = await getJson(url, { token: cfg.schemaToken, timeoutMs: cfg.fetchTimeoutMs, maxBytes: cfg.maxFetchBytes })
      if (res.status < 200 || res.status >= 300) throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
      json = res.json
    }
    if (!Array.isArray(json)) throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
    return json
  } catch (e) {
    if (e instanceof UpstreamTooLarge) throw new SsrfError('TOO_LARGE')
    if (e instanceof UpstreamError || e instanceof SyntaxError) throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
    throw e
  }
}

export async function listSchemas(cfg: SchemaConfig, service?: unknown): Promise<SchemaSummary[]> {
  return toSummaries(await fetchList(schemaService(cfg, service)))
}

async function byId(svc: SchemaService, id: string): Promise<SchemaDef> {
  // The schema service only reports a schema's formats and vct in this list, not on GET /credential-schema/:id.
  const list = await fetchList(svc)
  const matches = list.filter(isObj).filter((e) => e.schemaId === id)
  if (matches.length === 0) throw new SchemaError('SCHEMA_NOT_FOUND')
  const def = normalizeSchema(matches)
  if (!def) throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
  return def
}

/** Fetches and reads one schema. `ref` is {id} or {url}, exactly one. */
export async function loadSchema(cfg: SchemaConfig, ref: unknown): Promise<SchemaDef> {
  if (!cfg.schemaBaseUrl) throw new SchemaError('SCHEMA_NOT_CONFIGURED')
  if (!isObj(ref) || (ref.id === undefined) === (ref.url === undefined)) throw new SchemaError('BAD_SCHEMA_REF')
  // `service` (a schema service the user added) only goes with an id; a URL already names its host.
  if (ref.service !== undefined && ref.id === undefined) throw new SchemaError('BAD_SCHEMA_REF')
  const value = ref.id ?? ref.url
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) throw new SchemaError('BAD_SCHEMA_REF')
  const target: SchemaTarget = ref.id !== undefined ? { kind: 'id', id: value.trim() } : classifySchemaUrl(value.trim(), cfg)
  if (target.kind === 'id') return byId(schemaService(cfg, ref.service), target.id)

  const text = await fetchText(
    target.url,
    { allowlist: [new URL(cfg.schemaBaseUrl).hostname, ...cfg.schemaAllowlist], allowPrivate: cfg.allowPrivateNets },
    { timeoutMs: cfg.fetchTimeoutMs, maxBytes: cfg.maxFetchBytes },
  )
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
  }
  const def = normalizeSchema(json)
  if (!def) throw new SchemaError('SCHEMA_UPSTREAM_ERROR')
  return def
}

/**
 * The upstream query for POST /api/presentations {schemaRequest}: `query` is "dcql" (default) or
 * "pex" (Presentation Exchange). The schema is re-fetched here.
 */
export async function buildSchemaQuery(cfg: SchemaConfig, req: unknown): Promise<{ dcql_query: Dcql } | { presentation_definition: PresentationDefinition }> {
  if (!isObj(req)) throw new SchemaError('BAD_SCHEMA_REF')
  const style = req.query ?? 'dcql'
  if (style !== 'dcql' && style !== 'pex') throw new SchemaError('BAD_SCHEMA_REF')
  const def = await loadSchema(cfg, req.schemaRef)
  return style === 'pex' ? { presentation_definition: buildPresentationDefinition(def, req.format, req.fields) } : { dcql_query: buildDcql(def, req.format, req.fields) }
}
