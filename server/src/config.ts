import path from 'node:path'
import { stripTrailingSlashes } from './slashes.js'
import { parseTrustedIssuers, type TrustedIssuers } from './trust.js'
import type { OAuthConfig } from './oauth.js'
import type { PublicConfig } from './types.js'

// Runtime configuration: environment variables plus an optional verifier.config.json.
// Loaded once at startup. Nothing here is written back anywhere.

export type Dcql = { credentials: unknown[]; [k: string]: unknown }
export type PresentationDefinition = { input_descriptors: unknown[]; [k: string]: unknown }

// client_metadata.vp_formats of every request: the formats and signature types the verifier
// stack checks. Some wallets (Inji) refuse a request without it; a preset's clientMetadata can
// replace it.
export const DEFAULT_VP_FORMATS = {
  ldp_vp: { proof_type: ['Ed25519Signature2020', 'Ed25519Signature2018'] },
  ldp_vc: { proof_type: ['Ed25519Signature2020', 'Ed25519Signature2018'] },
  jwt_vp: { alg: ['EdDSA', 'ES256'] },
  jwt_vc_json: { alg: ['EdDSA', 'ES256'] },
  'vc+sd-jwt': { 'sd-jwt_alg_values': ['EdDSA', 'ES256'], 'kb-jwt_alg_values': ['EdDSA', 'ES256'] },
  'dc+sd-jwt': { 'sd-jwt_alg_values': ['EdDSA', 'ES256'], 'kb-jwt_alg_values': ['EdDSA', 'ES256'] },
}

// A W3C credential format is presented inside the matching presentation format.
const WITH_PRESENTATION: Record<string, string[]> = {
  ldp_vc: ['ldp_vc', 'ldp_vp'],
  jwt_vc_json: ['jwt_vc_json', 'jwt_vp'],
  'jwt_vc_json-ld': ['jwt_vc_json', 'jwt_vp'],
}

// vp_formats for a request for one `format`: only what that request needs, so the wallet link
// (and the QR code made from it) stays short. Unknown formats get the whole list.
export function vpFormatsFor(format: unknown): Record<string, unknown> {
  const all: Record<string, unknown> = DEFAULT_VP_FORMATS
  const keys = typeof format === 'string' ? (WITH_PRESENTATION[format] ?? [format]) : []
  const picked = Object.fromEntries(keys.filter((k) => k in all).map((k) => [k, all[k]]))
  return Object.keys(picked).length > 0 ? picked : all
}

export interface Preset {
  id: string
  label: string
  description: string
  // Exactly one of the two. DCQL query object, i.e. {"credentials": [...]}, is sent upstream as
  // `dcql_query`; a Presentation Exchange definition is sent as `presentation_definition`.
  dcql?: Dcql
  presentationDefinition?: PresentationDefinition
  clientMetadata?: Record<string, unknown>
}

export interface Config {
  port: number
  host: string
  logLevel: string
  credentialsBaseUrl: string | null
  oid4vcBaseUrl: string | null
  // Static bearer token, used only when no OAuth2 token URL is configured.
  oid4vcToken: string | null
  // OAuth2 client-credentials settings for oid4vc-service (when core runs with ENABLE_AUTH=true).
  oid4vcOAuth: OAuthConfig | null
  clientName: string
  presets: Preset[]
  languages: string[]
  allowCustomRequests: boolean
  trusted: TrustedIssuers | null
  clockSkewSeconds: number
  // How long a presentation request lives upstream (oid4vc-service VP_TXN_TTL); only drives the countdown.
  requestTtlSeconds: number
  qrAllowlist: string[]
  // Credential-schema service (the "Build request" tab). Null = feature off.
  schemaBaseUrl: string | null
  // Static bearer sent only to schemaBaseUrl; never logged or exposed.
  schemaToken: string | null
  // Extra hosts a user-supplied schema URL may point at (same syntax as qrAllowlist).
  schemaAllowlist: string[]
  // Schema id of the age credential (the "Age check" tab). Null = tab off.
  ageSchemaId: string | null
  allowPrivateNets: boolean
  fetchTimeoutMs: number
  maxFetchBytes: number
  bodyLimit: number
  staticDir: string | null
}

export interface ConfigIo {
  // Directory relative paths are resolved against.
  baseDir: string
  // File contents, or null when the file does not exist.
  readText: (absolutePath: string) => string | null
}

const DEFAULT_LANGUAGES = ['en', 'pt', 'fr', 'es', 'ar']

export const GENERIC_PRESET: Preset = {
  id: 'any-sd-jwt',
  label: 'Any SD-JWT credential',
  description: 'Asks the wallet for any dc+sd-jwt credential it holds.',
  dcql: { credentials: [{ id: 'any', format: 'dc+sd-jwt' }] },
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const csv = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const bool = (v: string | undefined, def = false) => (v === undefined || v === '' ? def : /^(1|true|yes|on)$/i.test(v))
const baseUrl = (v: string | undefined) => (v && v.trim() ? stripTrailingSlashes(v.trim()) : null)

function int(name: string, v: string | undefined, def: number, min = 0): number {
  if (v === undefined || v === '') return def
  const n = Number(v)
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer >= ${min}`)
  return n
}

export function parsePresets(raw: unknown): Preset[] {
  if (!Array.isArray(raw)) throw new Error('verifier config: "presets" must be an array')
  const seen = new Set<string>()
  return raw.map((p, i) => {
    if (!isObj(p)) throw new Error(`verifier config: presets[${i}] must be an object`)
    const { id, label, description, dcql, presentationDefinition, clientMetadata } = p
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error(`verifier config: presets[${i}].id must match [A-Za-z0-9_-]{1,64}`)
    if (seen.has(id)) throw new Error(`verifier config: duplicate preset id "${id}"`)
    seen.add(id)
    if (typeof label !== 'string' || !label) throw new Error(`verifier config: presets[${i}].label is required`)
    if ((dcql === undefined) === (presentationDefinition === undefined)) {
      throw new Error(`verifier config: presets[${i}] needs exactly one of "dcql" or "presentationDefinition"`)
    }
    if (dcql !== undefined && !isDcql(dcql)) throw new Error(`verifier config: presets[${i}].dcql must be {"credentials": [...]} with at least one entry`)
    if (presentationDefinition !== undefined && !isPresentationDefinition(presentationDefinition)) {
      throw new Error(`verifier config: presets[${i}].presentationDefinition must be {"input_descriptors": [...]} with at least one entry`)
    }
    return {
      id,
      label,
      description: typeof description === 'string' ? description : '',
      ...(dcql !== undefined ? { dcql: dcql as Dcql } : { presentationDefinition: presentationDefinition as PresentationDefinition }),
      ...(isObj(clientMetadata) ? { clientMetadata } : {}),
    }
  })
}

export function isDcql(v: unknown): v is Dcql {
  return isObj(v) && Array.isArray(v.credentials) && v.credentials.length > 0 && v.credentials.every(isObj)
}

// Presentation Exchange definition: at least a non-empty input_descriptors list. The rest
// (id, constraints, format) is validated by oid4vc-service.
export function isPresentationDefinition(v: unknown): v is PresentationDefinition {
  return isObj(v) && Array.isArray(v.input_descriptors) && v.input_descriptors.length > 0 && v.input_descriptors.every(isObj)
}

function readJson(io: ConfigIo, file: string, required: boolean, what: string): unknown {
  const abs = path.resolve(io.baseDir, file)
  const text = io.readText(abs)
  if (text === null) {
    if (required) throw new Error(`${what} not found: ${abs}`)
    return null
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${what} is not valid JSON: ${abs}`)
  }
}

// All three of token URL, client id and secret, or none. Without a token URL the static
// OID4VC_TOKEN (if any) is used as the bearer token.
function parseOAuth(env: NodeJS.ProcessEnv): OAuthConfig | null {
  const tokenUrl = env.OID4VC_TOKEN_URL?.trim()
  if (!tokenUrl) return null
  const clientId = env.OID4VC_CLIENT_ID?.trim()
  const clientSecret = env.OID4VC_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) throw new Error('OID4VC_TOKEN_URL needs OID4VC_CLIENT_ID and OID4VC_CLIENT_SECRET')
  return { tokenUrl, clientId, clientSecret, scope: env.OID4VC_SCOPE?.trim() || undefined }
}

export function loadConfig(env: NodeJS.ProcessEnv, io: ConfigIo): Config {
  const explicit = env.VERIFIER_CONFIG_FILE?.trim()
  const fileRaw = readJson(io, explicit || 'verifier.config.json', !!explicit, 'VERIFIER_CONFIG_FILE')
  const file = isObj(fileRaw) ? fileRaw : {}

  const presets = file.presets === undefined ? [GENERIC_PRESET] : parsePresets(file.presets)

  const trustedFile = env.TRUSTED_ISSUERS_FILE?.trim()
  const trustedRaw = trustedFile ? readJson(io, trustedFile, true, 'TRUSTED_ISSUERS_FILE') : null
  const trusted = trustedRaw === null ? null : parseTrustedIssuers(trustedRaw)

  const qrAllowlist = csv(env.QR_URL_ALLOWLIST)
  const languages = csv(env.LANGUAGES).length
    ? csv(env.LANGUAGES)
    : Array.isArray(file.languages) && file.languages.length
      ? file.languages.filter((l): l is string => typeof l === 'string')
      : DEFAULT_LANGUAGES

  const fileAge = isObj(file.age) ? file.age : {}
  const ageSchemaId = env.AGE_SCHEMA_ID?.trim() || (typeof fileAge.schemaId === 'string' ? fileAge.schemaId.trim() : '') || null

  const staticDir = env.STATIC_DIR?.trim()
  return {
    port: int('PORT', env.PORT, 3600, 1),
    host: env.HOST?.trim() || '0.0.0.0',
    logLevel: env.LOG_LEVEL?.trim() || 'info',
    credentialsBaseUrl: baseUrl(env.CREDENTIALS_BASE_URL),
    oid4vcBaseUrl: baseUrl(env.OID4VC_BASE_URL),
    oid4vcToken: env.OID4VC_TOKEN?.trim() || null,
    oid4vcOAuth: parseOAuth(env),
    clientName: (typeof file.clientName === 'string' && file.clientName) || env.VERIFIER_NAME?.trim() || 'Sunbird RC Reference Verifier',
    presets,
    languages,
    allowCustomRequests: bool(env.ALLOW_CUSTOM_REQUESTS),
    trusted,
    clockSkewSeconds: int('CLOCK_SKEW_SECONDS', env.CLOCK_SKEW_SECONDS, 60),
    requestTtlSeconds: int('REQUEST_TTL_SECONDS', env.REQUEST_TTL_SECONDS, 300, 1),
    qrAllowlist,
    schemaBaseUrl: baseUrl(env.SCHEMA_BASE_URL),
    schemaToken: env.SCHEMA_TOKEN?.trim() || null,
    schemaAllowlist: csv(env.SCHEMA_URL_ALLOWLIST),
    ageSchemaId,
    allowPrivateNets: bool(env.ALLOW_PRIVATE_NETS),
    fetchTimeoutMs: int('FETCH_TIMEOUT_MS', env.FETCH_TIMEOUT_MS, 10000, 1),
    maxFetchBytes: int('MAX_FETCH_BYTES', env.MAX_FETCH_BYTES, 256 * 1024, 1),
    bodyLimit: int('BODY_LIMIT_BYTES', env.BODY_LIMIT_BYTES, 2 * 1024 * 1024, 1),
    staticDir: staticDir ? path.resolve(io.baseDir, staticDir) : null,
  }
}

// What the browser may see. No URLs, tokens, trusted-issuer list or client metadata.
export function publicConfig(cfg: Config): PublicConfig {
  return {
    presets: cfg.presets.map(({ id, label, description, dcql, presentationDefinition }) => ({ id, label, description, dcql, presentationDefinition })),
    languages: cfg.languages,
    // Fetching a URL found in a QR needs an allowlist; without one that is off.
    qrUrlEnabled: cfg.qrAllowlist.length > 0,
    allowCustomRequests: cfg.allowCustomRequests,
    trustConfigured: cfg.trusted !== null,
    schemaBuilder: cfg.schemaBaseUrl !== null,
    // The tab lists the schema's fields through the schema service, so it needs both.
    ageSchemaId: cfg.schemaBaseUrl !== null ? cfg.ageSchemaId : null,
  }
}
