import type { ReactNode } from 'react'
import type { ResultState } from './useAsyncResult'
import ResultPanel from './ResultPanel'
import { useI18n } from './i18n/i18n'

// Busy / error / result area shared by the tabs. It is a polite live region so a screen reader
// announces "Checking…", an error, or the verdict heading when it appears.
export default function StatusRegion({
  state,
  busyText,
  children,
}: {
  state: ResultState
  busyText?: string
  children?: ReactNode
}) {
  const { t, errorText } = useI18n()
  return (
    <div className="status-region" aria-live="polite">
      {state.status === 'busy' && <p className="muted">{busyText ?? t('common.checking')}</p>}
      {state.status === 'error' && (
        <p className="error" role="alert">
          {errorText(state.error)}
        </p>
      )}
      {children}
      {state.status === 'done' && <ResultPanel result={state.result} />}
    </div>
  )
}
