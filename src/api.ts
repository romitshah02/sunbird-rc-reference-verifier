import type { PublicConfig, ResolvedSchema, SchemaSummary, VerifyResult } from '../server/src/types'
import { AppError, errorFromApi, isAbort } from './errors'

// Every call goes to the BFF with a relative URL, so the SPA needs no build-time configuration.

export async function call(path: string, init?: RequestInit): Promise<{ res: Response; body: unknown }> {
  let res: Response
  try {
    // Same-origin BFF calls only: reject anything that resolves elsewhere or outside /api/.
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) throw new AppError('network')
    res = await fetch(url, init)
  } catch (err) {
    if (isAbort(err)) throw err
    throw new AppError('network')
  }
  let body: unknown
  try {
    body = await res.json()
  } catch {
    body = undefined
  }
  return { res, body }
}

const post = (path: string, payload: unknown, signal?: AbortSignal): Promise<{ res: Response; body: unknown }> =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })

const isResult = (body: unknown): body is VerifyResult =>
  typeof body === 'object' && body !== null && (body as { state?: unknown }).state === 'done'

export async function getConfig(signal?: AbortSignal): Promise<PublicConfig> {
  const { res, body } = await call('/api/config', { signal })
  if (!res.ok || typeof body !== 'object' || body === null) throw new AppError('config')
  return body as PublicConfig
}

// The BFF answers with a full result (also with HTTP 502 when the verification service is down,
// in which case the result carries an UPSTREAM_ERROR reason).
export async function verifyCredential(credential: string, signal?: AbortSignal): Promise<VerifyResult> {
  const { res, body } = await post('/api/verify', { credential, kind: 'auto' }, signal)
  if (isResult(body)) return body
  throw errorFromApi(res.status, body)
}

// The text behind an https URL found in a QR code, fetched by the BFF (SSRF-guarded).
export async function resolveQr(url: string, signal?: AbortSignal): Promise<string> {
  const { res, body } = await post('/api/resolve-qr', { url }, signal)
  const credential = (body as { credential?: unknown } | null)?.credential
  if (res.ok && typeof credential === 'string' && credential) return credential
  throw errorFromApi(res.status, body)
}

// Schemas the "Build request" tab offers (the BFF lists them from the credential-schema service).
// `service` is another schema service the user added; without it the configured one is listed.
export async function listSchemas(signal?: AbortSignal, service?: string): Promise<SchemaSummary[]> {
  const query = service ? `?service=${encodeURIComponent(service)}` : ''
  const { res, body } = await call(`/api/schemas${query}`, { signal })
  if (res.ok && Array.isArray(body)) return body as SchemaSummary[]
  throw errorFromApi(res.status, body)
}

// One schema by id or URL: its formats (with why some cannot be chosen) and its fields.
export async function resolveSchema(ref: { id: string; service?: string } | { url: string }, signal?: AbortSignal): Promise<ResolvedSchema> {
  const { res, body } = await post('/api/schemas/resolve', ref, signal)
  if (res.ok && typeof body === 'object' && body !== null) return body as ResolvedSchema
  throw errorFromApi(res.status, body)
}
