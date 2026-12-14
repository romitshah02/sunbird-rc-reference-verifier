import { useCallback, useEffect, useRef, useState } from 'react'
import type { VerifyResult } from '../server/src/types'
import { isAbort, toFlowError, type FlowError } from './errors'

export type ResultState =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'error'; error: FlowError }
  | { status: 'done'; result: VerifyResult }

/**
 * Runs one verification at a time and keeps its result in component state only (never in
 * storage). Starting a new run, resetting or unmounting aborts the one in flight.
 */
export function useAsyncResult() {
  const [state, setState] = useState<ResultState>({ status: 'idle' })
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => () => ctrl.current?.abort(), [])

  const run = useCallback(async (job: (signal: AbortSignal) => Promise<VerifyResult>) => {
    ctrl.current?.abort()
    const mine = new AbortController()
    ctrl.current = mine
    setState({ status: 'busy' })
    try {
      const result = await job(mine.signal)
      if (!mine.signal.aborted) setState({ status: 'done', result })
    } catch (err) {
      if (!isAbort(err) && !mine.signal.aborted) setState({ status: 'error', error: toFlowError(err) })
    }
  }, [])

  const reset = useCallback(() => {
    ctrl.current?.abort()
    setState({ status: 'idle' })
  }, [])

  return { state, run, reset }
}
