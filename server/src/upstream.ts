// Calls to the operator-configured Sunbird RC services (credentials-service, oid4vc-service).
// Those URLs come from config, not from users, so the SSRF guard does not apply here.
// Bodies are parsed and returned to the caller only; nothing is logged or kept.

export class UpstreamError extends Error {
  constructor(message = 'upstream request failed') {
    super(message)
  }
}

// The response body exceeded the caller's maxBytes.
export class UpstreamTooLarge extends UpstreamError {}

export interface UpstreamResponse {
  status: number
  // Parsed JSON body, or undefined if the body was empty or not JSON.
  json: unknown
}

async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      void reader.cancel()
      throw new UpstreamTooLarge()
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function call(url: string, init: RequestInit, timeoutMs: number, maxBytes?: number): Promise<UpstreamResponse> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    // Connection refused, DNS failure, timeout. The cause is not exposed.
    throw new UpstreamError()
  }
  let json: unknown
  try {
    json = JSON.parse(maxBytes === undefined ? await res.text() : await readCapped(res, maxBytes))
  } catch (e) {
    if (e instanceof UpstreamTooLarge) throw e
    json = undefined
  }
  return { status: res.status, json }
}

export function postJson(url: string, body: unknown, opts: { token?: string | null; timeoutMs: number }): Promise<UpstreamResponse> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  return call(url, { method: 'POST', headers, body: JSON.stringify(body) }, opts.timeoutMs)
}

export function getJson(url: string, opts: { token?: string | null; timeoutMs: number; maxBytes?: number }): Promise<UpstreamResponse> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  return call(url, { method: 'GET', headers }, opts.timeoutMs, opts.maxBytes)
}
