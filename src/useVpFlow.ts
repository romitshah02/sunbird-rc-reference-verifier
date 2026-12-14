import { useCallback, useEffect, useState } from 'react'
import type { Reason, VerifyResult } from '../server/src/types'
import { isAbort, toFlowError, type FlowError } from './errors'
import { awaitResult, requestQr, type PresentationRequest } from './vpRequest'

export type VpState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; error: FlowError }
  | { status: 'ready'; link: string; expiresAt?: number }
  | { status: 'done'; result: VerifyResult }
  // The wallet shared nothing / the request expired before it answered; reasons carry the code.
  | { status: 'declined' | 'expired'; reasons: Reason[] }

/**
 * The request/poll state machine: ask the BFF for a QR, wait for the wallet to respond, surface
 * the result once. start() begins (or restarts) a request, reset() cancels and goes back to idle.
 */
export function useVpFlow() {
  const [state, setState] = useState<VpState>({ status: 'idle' })
  // The request being run; n changes on every start() so a retry re-runs the effect.
  const [job, setJob] = useState<{ request: PresentationRequest; n: number } | null>(null)

  useEffect(() => {
    if (!job) return
    const ctrl = new AbortController()
    ;(async () => {
      const { link, transactionId, expiresIn } = await requestQr(job.request, ctrl.signal)
      setState({ status: 'ready', link, expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : undefined })
      const answer = await awaitResult(transactionId, ctrl.signal)
      setState(answer.state === 'done' ? { status: 'done', result: answer } : { status: answer.state, reasons: answer.reasons })
    })().catch((err: unknown) => {
      if (isAbort(err)) return
      setState({ status: 'error', error: toFlowError(err) })
    })
    return () => ctrl.abort()
  }, [job])

  const start = useCallback((request: PresentationRequest) => {
    setState({ status: 'loading' })
    setJob((j) => ({ request, n: (j?.n ?? 0) + 1 }))
  }, [])
  const reset = useCallback(() => {
    setJob(null)
    setState({ status: 'idle' })
  }, [])
  return { state, start, reset }
}
