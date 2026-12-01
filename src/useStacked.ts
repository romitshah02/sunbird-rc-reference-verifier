import { useSyncExternalStore } from 'react'

// True while the request tabs are stacked into one column (same breakpoint as `.split` in index.css).
// Used where the stacked order has to differ from the two-column order: the DOM order then matches
// what keyboard and screen-reader users get, instead of being reshuffled only with CSS.
const QUERY = '(max-width: 60rem)'

const subscribe = (onChange: () => void) => {
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

export function useStacked(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  )
}
