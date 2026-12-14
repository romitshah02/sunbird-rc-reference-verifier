import type { ReactNode } from 'react'
import type { ResultState } from './useAsyncResult'
import { useI18n } from './i18n/i18n'
import { useShowResult } from './resultPage'

// Busy / error area shared by the tabs. It is a polite live region so a screen reader announces
// "Checking…" or an error. A finished result is shown on its own page.
export default function StatusRegion({
  state,
  busyText,
  ageThreshold,
  children,
}: {
  state: ResultState
  busyText?: string
  ageThreshold: number
  children?: ReactNode
}) {
  const { t, errorText } = useI18n()
  useShowResult(state.status === 'done' ? state.result : undefined, false, ageThreshold)
  return (
    <div className="status-region" aria-live="polite">
      {state.status === 'busy' && <p className="muted">{busyText ?? t('common.checking')}</p>}
      {state.status === 'error' && (
        <p className="error" role="alert">
          {errorText(state.error)}
        </p>
      )}
      {children}
    </div>
  )
}
