import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ResolvedSchema, SchemaSummary } from '../server/src/types'
import { listSchemas, resolveSchema } from './api'
import { isAbort, toFlowError, type FlowError } from './errors'
import { useI18n } from './i18n/i18n'
import { useStacked } from './useStacked'
import { useVpFlow } from './useVpFlow'
import VpFlowView from './VpFlowView'

type Ref = { id: string; service?: string }
type Loaded = { status: 'idle' } | { status: 'loading' } | { status: 'error'; error: FlowError } | { status: 'ready'; schema: ResolvedSchema; ref: Ref }

// Mode 4: build an OpenID4VP request from a credential schema. The user picks a format that
// allows selective disclosure and the fields to ask for; the BFF re-reads the schema and builds
// the DCQL query (or, for wallets such as Inji, a Presentation Exchange definition), then the
// usual QR / wait / result flow runs. Schema data lives in React state only.
export default function BuildTab() {
  const { t, errorText } = useI18n()
  const { state, start, reset } = useVpFlow()
  const [schemas, setSchemas] = useState<SchemaSummary[] | null>(null)
  const [listError, setListError] = useState<FlowError | null>(null)
  // Extra schema services the user added (kept in this page only). '' selects the configured one.
  const [services, setServices] = useState<string[]>([])
  const [service, setService] = useState('')
  const [serviceText, setServiceText] = useState('')
  const [serviceError, setServiceError] = useState<FlowError | null>(null)
  const [adding, setAdding] = useState(false)
  const [pick, setPick] = useState('')
  const [loaded, setLoaded] = useState<Loaded>({ status: 'idle' })
  const [format, setFormat] = useState('')
  const [query, setQuery] = useState<'dcql' | 'pex'>('dcql')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const loadCtrl = useRef<AbortController | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    listSchemas(ctrl.signal, service || undefined)
      .then(setSchemas)
      .catch((err: unknown) => {
        if (!isAbort(err)) setListError(toFlowError(err))
      })
    return () => ctrl.abort()
  }, [service])
  useEffect(() => () => loadCtrl.current?.abort(), [])

  const load = (ref: Ref) => {
    loadCtrl.current?.abort()
    const ctrl = new AbortController()
    loadCtrl.current = ctrl
    reset()
    setLoaded({ status: 'loading' })
    resolveSchema(ref, ctrl.signal)
      .then((schema) => {
        setLoaded({ status: 'ready', schema, ref })
        setFormat(schema.formats.find((f) => f.requestable)?.format ?? '')
        setChosen(new Set())
      })
      .catch((err: unknown) => {
        if (!isAbort(err)) setLoaded({ status: 'error', error: toFlowError(err) })
      })
  }

  // The id is looked up in the selected schema service.
  const onPick = (id: string) => {
    setPick(id)
    if (id) load({ id, ...(service ? { service } : {}) })
  }

  // Switching service clears the list, the selection and any loaded schema or request.
  const onService = (next: string) => {
    loadCtrl.current?.abort()
    reset()
    setLoaded({ status: 'idle' })
    setSchemas(null)
    setListError(null)
    setPick('')
    setService(next)
  }

  // Adding a service first lists its schemas, so a wrong or blocked URL fails here, not later.
  const onAddService = (e: FormEvent) => {
    e.preventDefault()
    const url = serviceText.trim()
    if (!url) return
    setServiceError(null)
    if (services.includes(url)) {
      setServiceText('')
      return onService(url)
    }
    setAdding(true)
    listSchemas(undefined, url)
      .then(() => {
        setServices((prev) => [...prev, url])
        setServiceText('')
        onService(url)
      })
      .catch((err: unknown) => setServiceError(toFlowError(err)))
      .finally(() => setAdding(false))
  }

  const busy = state.status === 'loading' || state.status === 'ready'
  const schema = loaded.status === 'ready' ? loaded.schema : null
  // SD-JWT formats have field selection; the others request the whole credential.
  const current = schema?.formats.find((f) => f.requestable && f.format === format)
  const selecting = current?.fieldSelection ?? false
  const fieldCount = schema?.fields.filter((f) => f.required || chosen.has(f.name)).length ?? 0
  // SD-JWT needs the schema's vct; the other formats do not.
  const blocker: FlowError | null = !schema
    ? null
    : !schema.formats.some((f) => f.requestable)
      ? { code: 'noRequestableFormat' }
      : selecting && !schema.vct
        ? { code: 'noVct' }
        : null
  const canRequest = !!schema && !blocker && !!current && (!selecting || fieldCount > 0) && !busy

  // "Select all" covers the optional fields; required ones are always requested and stay locked.
  const optional = schema?.fields.filter((f) => !f.required) ?? []
  const allChosen = optional.length > 0 && optional.every((f) => chosen.has(f.name))
  const someChosen = optional.some((f) => chosen.has(f.name))
  const selectAll = (on: boolean) => setChosen(on ? new Set(optional.map((f) => f.name)) : new Set())

  const toggle = (name: string, on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev)
      if (on) next.add(name)
      else next.delete(name)
      return next
    })

  const onFormat = (f: string) => {
    setFormat(f)
    setChosen(new Set())
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!schema || loaded.status !== 'ready' || !canRequest) return
    start({
      schemaRequest: {
        schemaRef: loaded.ref,
        format,
        query,
        fields: selecting ? schema.fields.filter((f) => f.required || chosen.has(f.name)).map((f) => f.name) : [],
      },
    })
  }

  // With two columns the field list sits on the right; stacked (phones) it goes inside the form,
  // above the Request button, so the order is: format, fields, Request, then the QR and result.
  const stacked = useStacked()
  const fieldsBlock =
    schema && selecting ? (
      <fieldset className="inline">
        <legend>{t('build.fields')}</legend>
        {optional.length > 0 && (
          <div>
            <label className="inline" htmlFor="field-all">
              <input
                id="field-all"
                type="checkbox"
                checked={allChosen}
                ref={(el) => {
                  if (el) el.indeterminate = someChosen && !allChosen
                }}
                disabled={busy || !!blocker}
                onChange={(e) => selectAll(e.target.checked)}
              />{' '}
              <strong>{t('build.selectAll')}</strong>
            </label>
          </div>
        )}
        {schema.fields.map((f, i) => (
          <div key={f.name}>
            <label className="inline" htmlFor={`field-${i}`}>
              <input
                id={`field-${i}`}
                type="checkbox"
                checked={f.required || chosen.has(f.name)}
                disabled={f.required || busy || !!blocker}
                onChange={(e) => toggle(f.name, e.target.checked)}
              />{' '}
              {f.name} <span className="muted">({f.type})</span>
              {f.required && <span className="muted"> — {t('build.required')}</span>}
            </label>
          </div>
        ))}
      </fieldset>
    ) : null

  return (
    <div className="panel split">
      <div className="split-main">
      {services.length > 0 && (
        <>
          <label htmlFor="schema-service">{t('build.service')}</label>
          <select id="schema-service" value={service} disabled={busy} onChange={(e) => onService(e.target.value)}>
            <option value="">{t('build.serviceDefault')}</option>
            {services.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </>
      )}
      <form onSubmit={onAddService}>
        <label htmlFor="service-add">{t('build.serviceAdd')}</label>
        <div className="row">
          <input
            id="service-add"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            className="grow"
            value={serviceText}
            disabled={busy || adding}
            onChange={(e) => setServiceText(e.target.value)}
          />
          <button type="submit" className="button button-secondary" disabled={busy || adding || !serviceText.trim()}>
            {t('build.serviceAddButton')}
          </button>
        </div>
        {serviceError && (
          <p className="error" role="alert">
            {errorText(serviceError)}
          </p>
        )}
      </form>

      <label htmlFor="schema-pick">{t('build.pick')}</label>
      <select id="schema-pick" value={pick} disabled={busy} onChange={(e) => onPick(e.target.value)}>
        <option value="">{t('build.pickNone')}</option>
        {schemas?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {schemas?.length === 0 && <p className="muted">{t('build.noSchemas')}</p>}
      {listError && (
        <p className="error" role="alert">
          {errorText(listError)}
        </p>
      )}

      <div className="status-region" aria-live="polite">
        {loaded.status === 'loading' && <p className="muted">{t('build.loading')}</p>}
        {loaded.status === 'error' && (
          <p className="error" role="alert">
            {errorText(loaded.error)}
          </p>
        )}
        {blocker && (
          <p className="error" role="alert">
            {errorText(blocker)}
          </p>
        )}
      </div>

      {schema && (
        <form onSubmit={submit}>
          <h2>{schema.name}</h2>
          <p className="muted">
            {t('build.vct')}: <code>{schema.vct ?? t('common.unknown')}</code>
          </p>

          <fieldset className="inline">
            <legend>{t('build.format')}</legend>
            {schema.formats.map((f, i) => (
              <div key={f.format}>
                <label className="inline" htmlFor={`format-${i}`}>
                  <input
                    id={`format-${i}`}
                    type="radio"
                    name="format"
                    value={f.format}
                    checked={format === f.format}
                    disabled={!f.requestable || busy}
                    aria-describedby={f.reason ? `format-${i}-reason` : undefined}
                    onChange={() => onFormat(f.format)}
                  />{' '}
                  <code>{f.format}</code>
                </label>
                {f.reason && (
                  <span id={`format-${i}-reason`} className="muted">
                    {' '}
                    {t(`build.reason.${f.reason}`)}
                  </span>
                )}
              </div>
            ))}
          </fieldset>

          <fieldset className="inline">
            <legend>{t('build.query')}</legend>
            {(['dcql', 'pex'] as const).map((q) => (
              <div key={q}>
                <label className="inline" htmlFor={`query-${q}`}>
                  <input id={`query-${q}`} type="radio" name="query" checked={query === q} disabled={busy} onChange={() => setQuery(q)} />{' '}
                  {t(`build.query.${q}`)}
                </label>
              </div>
            ))}
          </fieldset>

          {current && !selecting && <p className="notice">{t('build.wholeCredential')}</p>}
          {stacked && fieldsBlock}
          <div className="row">
            <button type="submit" className="button" disabled={!canRequest}>
              {t('build.request')}
            </button>
            {(state.status === 'done' || state.status === 'declined' || state.status === 'expired') && (
              <button type="button" className="button button-secondary" onClick={reset}>
                {t('present.another')}
              </button>
            )}
          </div>
        </form>
      )}
      </div>

      <div className="split-side">
        {!stacked && fieldsBlock}

        <VpFlowView state={state} reset={reset} />
      </div>
    </div>
  )
}
