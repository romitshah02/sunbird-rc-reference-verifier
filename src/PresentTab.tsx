import { useState, type FormEvent } from 'react'
import type { PublicConfig } from '../server/src/types'
import { useI18n } from './i18n/i18n'
import type { PresentationRequest } from './vpRequest'
import { useVpFlow } from './useVpFlow'
import VpFlowView from './VpFlowView'

// Mode 3: ask a wallet for a presentation (OpenID4VP). The BFF creates the request and polls the
// upstream; this tab shows the QR and then the result, which exists only in React state.
export default function PresentTab({ config }: { config: PublicConfig }) {
  const { t } = useI18n()
  const { state, start, reset } = useVpFlow()
  const [presetId, setPresetId] = useState(config.presets[0]?.id ?? '')
  const [custom, setCustom] = useState(false)
  const [mode, setMode] = useState<'dcql' | 'pex'>('dcql')
  const [requestText, setRequestText] = useState('')
  const [invalid, setInvalid] = useState(false)

  const busy = state.status === 'loading' || state.status === 'ready'

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setInvalid(false)
    let request: PresentationRequest
    if (custom) {
      try {
        const parsed: unknown = JSON.parse(requestText)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
        request = mode === 'dcql' ? { dcql: parsed } : { presentationDefinition: parsed }
      } catch {
        return setInvalid(true)
      }
    } else if (presetId) {
      request = { presetId }
    } else return
    start(request)
  }

  return (
    <div className="panel split">
      <div className="split-main">
      <form onSubmit={submit}>
        {config.presets.length > 0 && (
          <fieldset className="preset-cards" disabled={custom || busy}>
            <legend>{t('present.preset')}</legend>
            {config.presets.map((p) => (
              <label key={p.id} className={`preset-card${p.id === presetId && !custom ? ' is-selected' : ''}`}>
                <input
                  type="radio"
                  name="preset"
                  value={p.id}
                  checked={p.id === presetId}
                  onChange={() => setPresetId(p.id)}
                />
                <span>
                  <strong>{p.label}</strong>
                  {p.description && <span className="muted preset-desc">{p.description}</span>}
                </span>
              </label>
            ))}
          </fieldset>
        )}

        {config.allowCustomRequests && (
          <>
            <label className="inline" htmlFor="custom-dcql-toggle">
              <input
                id="custom-dcql-toggle"
                type="checkbox"
                checked={custom}
                disabled={busy}
                onChange={(e) => setCustom(e.target.checked)}
              />{' '}
              {t('present.custom')}
            </label>
            {custom && (
              <>
                <fieldset className="inline">
                  <legend>{t('present.customMode')}</legend>
                  {(['dcql', 'pex'] as const).map((m) => (
                    <label key={m} className="inline" htmlFor={`custom-mode-${m}`}>
                      <input
                        id={`custom-mode-${m}`}
                        type="radio"
                        name="custom-mode"
                        checked={mode === m}
                        disabled={busy}
                        onChange={() => setMode(m)}
                      />{' '}
                      {t(`present.mode.${m}`)}{' '}
                    </label>
                  ))}
                </fieldset>
                <label htmlFor="custom-request">{t(`present.customLabel.${mode}`)}</label>
                <textarea
                  id="custom-request"
                  rows={8}
                  spellCheck={false}
                  disabled={busy}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? 'custom-request-error' : undefined}
                  value={requestText}
                  onChange={(e) => setRequestText(e.target.value)}
                />
                {invalid && (
                  <p id="custom-request-error" className="error" role="alert">
                    {t(mode === 'dcql' ? 'present.invalidDcql' : 'present.invalidPex')}
                  </p>
                )}
              </>
            )}
          </>
        )}

        <div className="row">
          <button type="submit" className="button" disabled={busy || (!custom && !presetId)}>
            {t('present.request')}
          </button>
          {(state.status === 'done' || state.status === 'declined' || state.status === 'expired') && (
            <button type="button" className="button button-secondary" onClick={reset}>
              {t('present.another')}
            </button>
          )}
        </div>
      </form>
      </div>

      <div className="split-side">
        <VpFlowView state={state} reset={reset} />
      </div>
    </div>
  )
}
