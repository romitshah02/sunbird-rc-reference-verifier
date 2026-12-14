import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { PublicConfig, VerifyResult } from '../server/src/types'
import { getConfig } from './api'
import { isAbort, toFlowError, type FlowError } from './errors'
import { useI18n } from './i18n/i18n'
import LanguageSelect from './LanguageSelect'
import QrTab from './QrTab'
import RequestTab from './RequestTab'
import ResultPanel from './ResultPanel'
import { ShowResultContext } from './resultPage'

const TABS = ['request', 'qr'] as const
type Tab = (typeof TABS)[number]

export default function App() {
  const { t, errorText } = useI18n()
  const [config, setConfig] = useState<PublicConfig | null>(null)
  const [configError, setConfigError] = useState<FlowError | null>(null)
  const [tab, setTab] = useState<Tab>('request')
  // The finished result, on its own page. Memory only: a reload, or Back, drops it. The form stays
  // mounted (hidden) underneath, so Back returns to the same tab, inputs and scroll position.
  const [shown, setShown] = useState<{ result: VerifyResult; presentation: boolean } | null>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const scrollY = useRef(0)
  const showResult = useCallback((result: VerifyResult, presentation: boolean) => {
    scrollY.current = window.scrollY
    history.pushState(null, '')
    setShown({ result, presentation })
  }, [])
  useEffect(() => {
    const onPop = () => setShown(null)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    if (shown) {
      window.scrollTo(0, 0)
      pageRef.current?.focus()
    } else if (scrollY.current) {
      window.scrollTo(0, scrollY.current)
      tabRefs.current[tab]?.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of page matters, not of tab
  }, [shown])
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ request: null, qr: null })

  useEffect(() => {
    const ctrl = new AbortController()
    getConfig(ctrl.signal)
      .then(setConfig)
      .catch((err: unknown) => {
        if (!isAbort(err)) setConfigError(toFlowError(err))
      })
    return () => ctrl.abort()
  }, [])

  const tabs: readonly Tab[] = TABS

  // Arrow keys / Home / End move between tabs (WAI-ARIA tabs pattern).
  const onKeyDown = (e: KeyboardEvent) => {
    const i = tabs.indexOf(tab)
    const next =
      e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length]
      : e.key === 'ArrowLeft' ? tabs[(i + tabs.length - 1) % tabs.length]
      : e.key === 'Home' ? tabs[0]
      : e.key === 'End' ? tabs[tabs.length - 1]
      : null
    if (!next) return
    e.preventDefault()
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  return (
    <ShowResultContext.Provider value={showResult}>
      <div className="app">
        <header className="topbar">
          <h1 className="brand">{t('app.title')}</h1>
          {!shown && (
            <div role="tablist" aria-label={t('tabs.label')} className="tabs">
              {tabs.map((id) => (
                <button
                  key={id}
                  ref={(el) => {
                    tabRefs.current[id] = el
                  }}
                  role="tab"
                  type="button"
                  id={`tab-${id}`}
                  aria-selected={tab === id}
                  aria-controls={`panel-${id}`}
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                  onKeyDown={onKeyDown}
                >
                  {t(`tab.${id}`)}
                </button>
              ))}
            </div>
          )}
          <LanguageSelect allowed={config?.languages} />
        </header>

        <main>
          {shown && (
            <div ref={pageRef} tabIndex={-1} className="result-page">
              <ResultPanel result={shown.result} presentation={shown.presentation} />
              <button type="button" className="button" onClick={() => history.back()}>
                {t('result.verifyAnother')}
              </button>
            </div>
          )}
          <div hidden={!!shown}>
            <p className="muted subtitle">{t('app.subtitle')}</p>

            {configError && (
              <p className="error" role="alert">
                {errorText(configError)}
              </p>
            )}
            {!config && !configError && <p className="muted">{t('app.loading')}</p>}

            {config &&
              tabs.map((id) => (
                <div key={id} role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={tab !== id}>
                  {tab === id && id === 'qr' && <QrTab qrUrlEnabled={config.qrUrlEnabled} />}
                  {tab === id && id === 'request' && <RequestTab config={config} />}
                </div>
              ))}
          </div>
        </main>

        <footer className="app-footer muted">{t('app.privacy')}</footer>
      </div>
    </ShowResultContext.Provider>
  )
}
