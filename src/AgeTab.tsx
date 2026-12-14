import { useEffect, useState, type FormEvent } from 'react'
import type { PublicConfig, ResolvedSchema } from '../server/src/types'
import { ageField, ageThresholds } from '../server/src/age'
import { resolveSchema } from './api'
import { isAbort, toFlowError, type FlowError } from './errors'
import { useI18n } from './i18n/i18n'
import QrTab from './QrTab'
import { useVpFlow } from './useVpFlow'
import VpFlowView from './VpFlowView'

type Method = 'wallet' | 'scan'

// Age check: the verifier picks a minimum age, then either asks the wallet (a request QR, bound to
// the holder's key) or scans the holder's credential QR (no holder binding). Either way the answer
// is one page: allowed or not allowed. The thresholds are the age_over_NN fields the configured
// schema declares; the request asks for that one field only. Schema data lives in React state only.
export default function AgeTab({ config, schemaId }: { config: PublicConfig; schemaId: string }) {
  const { t, errorText } = useI18n()
  const { state, start, reset } = useVpFlow()
  const [schema, setSchema] = useState<ResolvedSchema | null>(null)
  const [error, setError] = useState<FlowError | null>(null)
  const [threshold, setThreshold] = useState<number | null>(null)
  const [method, setMethod] = useState<Method>('wallet')
  const [query, setQuery] = useState<'dcql' | 'pex'>('dcql')

  useEffect(() => {
    const ctrl = new AbortController()
    resolveSchema({ id: schemaId }, ctrl.signal)
      .then((s) => {
        setSchema(s)
        const offered = ageThresholds(s.fields)
        setThreshold(offered.includes(18) ? 18 : (offered[0] ?? null))
      })
      .catch((err: unknown) => {
        if (!isAbort(err)) setError(toFlowError(err))
      })
    return () => ctrl.abort()
  }, [schemaId])

  const thresholds = schema ? ageThresholds(schema.fields) : []
  // Only a format with field selection can ask for the one age flag.
  const format = schema?.formats.find((f) => f.requestable && f.fieldSelection)?.format
  const unavailable = !!schema && (thresholds.length === 0 || !format || !schema.vct)
  const busy = state.status === 'loading' || state.status === 'ready'

  const onMethod = (next: Method) => {
    reset()
    setMethod(next)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!schema || !format || threshold === null || busy) return
    start({ schemaRequest: { schemaRef: { id: schemaId }, format, query, fields: [ageField(threshold)] } })
  }

  return (
    <div className="panel">
      {error && (
        <p className="error" role="alert">
          {errorText(error)}
        </p>
      )}
      {!schema && !error && <p className="muted">{t('age.loading')}</p>}
      {unavailable && (
        <p className="error" role="alert">
          {t('age.unavailable')}
        </p>
      )}

      {schema && !unavailable && threshold !== null && (
        <>
          <fieldset className="inline">
            <legend>{t('age.threshold')}</legend>
            {thresholds.map((n) => (
              <label key={n} className="inline" htmlFor={`age-${n}`}>
                <input id={`age-${n}`} type="radio" name="age-threshold" checked={threshold === n} disabled={busy} onChange={() => setThreshold(n)} />{' '}
                {t('age.over', { n })}
              </label>
            ))}
          </fieldset>

          <fieldset className="inline">
            <legend>{t('age.method')}</legend>
            {(['wallet', 'scan'] as const).map((m) => (
              <label key={m} className="inline" htmlFor={`age-method-${m}`}>
                <input id={`age-method-${m}`} type="radio" name="age-method" checked={method === m} disabled={busy} onChange={() => onMethod(m)} />{' '}
                {t(`age.method.${m}`)}
              </label>
            ))}
          </fieldset>

          {method === 'wallet' ? (
            <>
            <form onSubmit={submit}>
              <fieldset className="inline">
                <legend>{t('build.query')}</legend>
                {(['dcql', 'pex'] as const).map((q) => (
                  <label key={q} className="inline" htmlFor={`age-query-${q}`}>
                    <input id={`age-query-${q}`} type="radio" name="age-query" checked={query === q} disabled={busy} onChange={() => setQuery(q)} />{' '}
                    {t(`build.query.${q}`)}
                  </label>
                ))}
              </fieldset>
              <div className="row">
                <button type="submit" className="button" disabled={busy}>
                  {t('age.request')}
                </button>
                {(state.status === 'declined' || state.status === 'expired') && (
                  <button type="button" className="button button-secondary" onClick={reset}>
                    {t('present.another')}
                  </button>
                )}
              </div>
            </form>
            <VpFlowView state={state} reset={reset} ageThreshold={threshold} />
            </>
          ) : (
            <>
              <p className="notice">{t('age.scanNotice')}</p>
              <QrTab qrUrlEnabled={config.qrUrlEnabled} ageThreshold={threshold} />
            </>
          )}
        </>
      )}
    </div>
  )
}
