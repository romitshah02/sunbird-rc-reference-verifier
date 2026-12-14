// Shared result contract between the BFF and the SPA. Types only (the SPA imports this file
// with `import type`), so keep it free of Node and DOM APIs.

// NOT_APPLICABLE: nothing to check (a credential with no credentialStatus entry has no revocation status).
export type CheckState = 'OK' | 'FAILED' | 'NOT_CHECKED' | 'NOT_APPLICABLE'
export type CheckName = 'signature' | 'issuerKey' | 'validity' | 'status' | 'holderBinding'
export type Checks = Record<CheckName, CheckState>

export const CHECK_NAMES: readonly CheckName[] = ['signature', 'issuerKey', 'validity', 'status', 'holderBinding']

export type ReasonCode =
  | 'SIGNATURE_INVALID'
  | 'ISSUER_KEY_UNRESOLVED'
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'STATUS_FAILED'
  | 'REVOKED'
  | 'STATUS_NOT_CHECKED'
  | 'HOLDER_BINDING_FAILED'
  | 'NONCE_MISMATCH'
  | 'CLAIMS_NOT_SATISFIED'
  | 'MALFORMED_CREDENTIAL'
  | 'PRESENTATION_DECLINED'
  | 'REQUEST_EXPIRED'
  | 'ISSUER_UNTRUSTED'
  | 'UNSUPPORTED_FORMAT'
  | 'UPSTREAM_ERROR'
  // A required check (detail = check name) could not be performed. Not a verdict on its own.
  | 'CHECK_NOT_CHECKED'

export interface Reason {
  code: ReasonCode
  detail?: string
}

export interface Trust {
  // null = unknown (no trusted-issuers list configured).
  trusted: boolean | null
  issuer: string | null
  name?: string
}

export interface CredentialSummary {
  format: string
  issuer: string | null
  type: string | null
  validFrom: string | null
  validUntil: string | null
  trusted: boolean | null
}

// VALID: every required check OK and the issuer is not known to be untrusted.
// UNTRUSTED: every required check OK (the credential is authentic), but the issuer is not on the
//   configured trusted list. Whether to accept it is the verifier's call; it is not a forgery.
// INVALID: a check FAILED, the presentation does not answer the request, or the issuer is untrusted
//   while a required check also did not pass.
// INCOMPLETE: nothing failed, but a required check could not be performed.
// Required checks: signature, issuerKey, validity, status. holderBinding is required only
// where it applies, i.e. for presentations; on direct verification it is always NOT_CHECKED.
export type Overall = 'VALID' | 'UNTRUSTED' | 'INVALID' | 'INCOMPLETE'

export interface VerifyResult {
  state: 'done'
  overall: Overall
  cryptographicallyValid: boolean
  checks: Checks
  trust: Trust
  claims?: Record<string, unknown>
  credentials?: CredentialSummary[]
  reasons: Reason[]
}

// declined / expired carry their reason (PRESENTATION_DECLINED / REQUEST_EXPIRED).
export type PresentationResponse =
  | { state: 'pending' }
  | { state: 'declined'; reasons: Reason[] }
  | { state: 'expired'; reasons: Reason[] }
  | VerifyResult

// Exactly one of dcql / presentationDefinition is set.
export interface PublicPreset {
  id: string
  label: string
  description: string
  dcql?: unknown
  presentationDefinition?: unknown
}

export interface PublicConfig {
  presets: PublicPreset[]
  languages: string[]
  qrUrlEnabled: boolean
  allowCustomRequests: boolean
  trustConfigured: boolean
  // The "Build request" tab is available (SCHEMA_BASE_URL is set).
  schemaBuilder: boolean
  // The credential schema the "Age check" tab asks for (verifier.config.json age.schemaId, or
  // AGE_SCHEMA_ID); null hides the tab. It also needs the schema service (schemaBuilder).
  ageSchemaId: string | null
}

// --- "Build request": DCQL from a credential schema ---

// Stable error codes (HTTP body {error: code}) of /api/schemas*, and of /api/presentations when
// the body is {schemaRequest}. SSRF codes (BAD_URL, URL_NOT_ALLOWED, PRIVATE_ADDRESS, TOO_LARGE,
// TIMEOUT, FETCH_FAILED) can also occur for a user-supplied schema URL.
export type SchemaErrorCode =
  | 'SCHEMA_NOT_CONFIGURED' // 503
  | 'BAD_SCHEMA_REF' // 400: not exactly one of id / url
  | 'SCHEMA_NOT_FOUND' // 404
  | 'SCHEMA_UPSTREAM_ERROR' // 502: schema service unreachable, errored or answered garbage
  | 'NO_VCT' // 422: the schema has no vct, which the SD-JWT formats need
  | 'NO_REQUESTABLE_FORMAT' // 422: none of the schema's formats can be requested here
  | 'FORMAT_NOT_REQUESTABLE' // 422: chosen format is not one of the schema's requestable formats
  | 'UNKNOWN_FIELD' // 422: a field is not a property of the schema
  | 'NO_FIELDS' // 422: no fields chosen for a format with field selection
  | 'FIELDS_NOT_ALLOWED' // 422: fields sent for a format without field selection (whole credential)

// Why a declared format cannot be requested.
export type FormatReason = 'MDOC_UNSUPPORTED' | 'UNKNOWN_FORMAT'

export interface SchemaSummary {
  id: string
  name: string
  vct: string | null
  formats: string[]
}

// requestable: the format may be asked for. fieldSelection: the user may pick fields (SD-JWT only);
// without it the whole credential is requested. reason is set only when not requestable.
export interface SchemaFormat {
  format: string
  requestable: boolean
  fieldSelection: boolean
  reason?: FormatReason
}

export interface SchemaField {
  name: string
  type: string
  required: boolean
}

export interface ResolvedSchema {
  id: string
  name: string
  vct: string | null
  formats: SchemaFormat[]
  fields: SchemaField[]
}

// Body of POST /api/presentations for a schema-built request. Exactly one of id / url.
// service: base URL of a schema service the user added; only with an id.
// fields: required for a format with field selection; must be empty or omitted otherwise.
// query: what is sent to the wallet, DCQL (default) or Presentation Exchange (for example Inji).
export interface SchemaRequest {
  schemaRef: { id?: string; url?: string; service?: string }
  format: string
  query?: 'dcql' | 'pex'
  fields?: string[]
}
