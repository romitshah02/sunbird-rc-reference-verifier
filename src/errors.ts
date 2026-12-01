// Failures carry a code + params instead of English text; the UI translates them
// (error.<code> keys in src/i18n).
export type ErrorCode =
  | 'config'
  | 'network'
  | 'http'
  | 'badInput'
  | 'url'
  | 'fetch'
  | 'upstream'
  | 'noLink'
  | 'noTransactionId'
  | 'expired'
  | 'timeout'
  | 'badSchemaRef'
  | 'schemaNotConfigured'
  | 'schemaNotFound'
  | 'schemaUpstream'
  | 'noVct'
  | 'noRequestableFormat'
  | 'formatNotRequestable'
  | 'unknownField'
  | 'noFields'
  | 'fieldsNotAllowed'
export type ErrorParams = Record<string, string | number>

// What the UI state stores. 'unknown' is anything that is not an AppError; its params.message
// is the raw text.
export interface FlowError {
  code: ErrorCode | 'unknown'
  params?: ErrorParams
}

export class AppError extends Error {
  code: ErrorCode
  params?: ErrorParams
  constructor(code: ErrorCode, params?: ErrorParams) {
    super(code)
    this.code = code
    this.params = params
  }
}

export const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError'

export function toFlowError(err: unknown): FlowError {
  return err instanceof AppError
    ? { code: err.code, params: err.params }
    : { code: 'unknown', params: { message: err instanceof Error ? err.message : String(err) } }
}

// Maps an `{error: CODE}` answer from the BFF to a UI error code.
export function errorFromApi(status: number, body: unknown): AppError {
  const code = (body as { error?: unknown } | null)?.error
  switch (code) {
    case 'URL_NOT_ALLOWED':
    case 'PRIVATE_ADDRESS':
    case 'BAD_URL':
      return new AppError('url')
    case 'TOO_LARGE':
    case 'TIMEOUT':
    case 'FETCH_FAILED':
      return new AppError('fetch')
    case 'UPSTREAM_ERROR':
    case 'UPSTREAM_NOT_CONFIGURED':
      return new AppError('upstream')
    case 'NOT_FOUND':
      return new AppError('expired')
    case 'BAD_SCHEMA_REF':
      return new AppError('badSchemaRef')
    case 'SCHEMA_NOT_CONFIGURED':
      return new AppError('schemaNotConfigured')
    case 'SCHEMA_NOT_FOUND':
      return new AppError('schemaNotFound')
    case 'SCHEMA_UPSTREAM_ERROR':
      return new AppError('schemaUpstream')
    case 'NO_VCT':
      return new AppError('noVct')
    case 'NO_REQUESTABLE_FORMAT':
      return new AppError('noRequestableFormat')
    case 'FORMAT_NOT_REQUESTABLE':
      return new AppError('formatNotRequestable')
    case 'UNKNOWN_FIELD':
      return new AppError('unknownField')
    case 'NO_FIELDS':
      return new AppError('noFields')
    case 'FIELDS_NOT_ALLOWED':
      return new AppError('fieldsNotAllowed')
    case 'BAD_REQUEST':
    case 'BAD_DCQL':
    case 'BAD_PRESENTATION_DEFINITION':
    case 'UNKNOWN_PRESET':
    case 'CUSTOM_REQUESTS_DISABLED':
    case 'PAYLOAD_TOO_LARGE':
      return new AppError('badInput')
    default:
      return new AppError('http', { status })
  }
}
