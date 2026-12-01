import type { PresentationResponse, SchemaRequest } from '../server/src/types'
import { call } from './api'
import { AppError, errorFromApi } from './errors'

const POLL_MS = 2000
const TIMEOUT_MS = 5 * 60 * 1000

// What to ask the wallet for: one of the configured presets, or (when the verifier allows it)
// a custom DCQL query or Presentation Exchange definition, or a schema and the fields picked from
// it (the BFF re-fetches the schema and builds the query). The BFF holds the verifier URL and
// credentials, not the browser.
export type PresentationRequest =
  | { presetId: string }
  | { dcql: unknown }
  | { presentationDefinition: unknown }
  | { schemaRequest: SchemaRequest }

// A final answer from the BFF: a result, or the wallet declined, or the request expired.
export type FinalAnswer = Exclude<PresentationResponse, { state: 'pending' }>

export async function requestQr(
  request: PresentationRequest,
  signal: AbortSignal,
): Promise<{ link: string; transactionId: string; expiresIn?: number }> {
  const { res, body } = await call('/api/presentations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  })
  if (!res.ok) throw errorFromApi(res.status, body)

  const data = (body ?? {}) as { link?: unknown; transactionId?: unknown; expiresIn?: unknown }
  if (typeof data.link !== 'string' || !data.link) throw new AppError('noLink')
  if (typeof data.transactionId !== 'string' || !data.transactionId) throw new AppError('noTransactionId')
  const expiresIn = typeof data.expiresIn === 'number' && data.expiresIn > 0 ? data.expiresIn : undefined
  return { link: data.link, transactionId: data.transactionId, expiresIn }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })

// Polls the BFF until the wallet has responded. The first final answer carries the whole result
// and the upstream then forgets the transaction, so it is kept only in React state.
export async function awaitResult(transactionId: string, signal: AbortSignal): Promise<FinalAnswer> {
  const url = `/api/presentations/${encodeURIComponent(transactionId)}`
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    const { res, body } = await call(url, { signal })
    if (!res.ok) throw errorFromApi(res.status, body)
    const answer = body as PresentationResponse
    if (answer.state !== 'pending') return answer
    await sleep(POLL_MS, signal)
  }
  throw new AppError('timeout')
}
