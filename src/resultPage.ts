import { createContext, useContext, useEffect } from 'react'
import type { VerifyResult } from '../server/src/types'

// A finished verification is shown on its own page (see App). The result is handed up in memory;
// it never goes into the URL or storage.
// `age` is the threshold asked for, so the page shows allowed / not allowed for it.
type ShowResult = (result: VerifyResult, presentation: boolean, age: number) => void

export const ShowResultContext = createContext<ShowResult>(() => {})

/** Call with a result when a verification finishes (undefined while there is none). */
export function useShowResult(result: VerifyResult | undefined, presentation: boolean, age: number) {
  const show = useContext(ShowResultContext)
  useEffect(() => {
    if (result) show(result, presentation, age)
  }, [result, presentation, age, show])
}
