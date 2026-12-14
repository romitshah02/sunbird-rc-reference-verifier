import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ageVerdict } from '../../server/src/age'
import type { PublicConfig, VerifyResult } from '../../server/src/types'
import { getConfig } from '../api'
import { isAbort } from '../errors'
import { useI18n } from '../i18n/i18n'
import { useAgeSchema } from '../shop/useAgeSchema'
import Scanner from './Scanner'

type Step = 'choose' | 'scan' | 'verdict'

// The shop counter. A customer approves sharing their age in their own wallet; the assistant picks
// the age limit for the sale, scans the QR code the wallet shows, and the age check service (the
// Sunbird RC verifier) answers. The shop sees one thing: sale allowed or sale declined. Nothing is
// stored; a reload starts over.
export default function CounterApp() {
  const { errorText, reasonText } = useI18n()
  // undefined = still loading the verifier's configuration; null = it could not be loaded.
  const [config, setConfig] = useState<PublicConfig | null | undefined>(undefined)
  const schema = useAgeSchema(config === undefined ? undefined : (config?.ageSchemaId ?? null))
  const [step, setStep] = useState<Step>('choose')
  const [picked, setPicked] = useState<number | null>(null)
  const [result, setResult] = useState<VerifyResult | null>(null)
  const firstStep = useRef(true)

  useEffect(() => {
    const ctrl = new AbortController()
    getConfig(ctrl.signal)
      .then(setConfig)
      .catch((err: unknown) => {
        if (!isAbort(err)) setConfig(null)
      })
    return () => ctrl.abort()
  }, [])

  // A new screen starts at the top with its heading focused, so it is announced.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false
      return
    }
    window.scrollTo(0, 0)
    document.getElementById('page-title')?.focus()
  }, [step])

  const offered = schema.status === 'ready' ? schema.thresholds : []
  const limit = picked ?? (offered.includes(18) ? 18 : (offered[0] ?? null))
  const allowed = result !== null && limit !== null ? ageVerdict(result, limit) : false

  const start = (e: FormEvent) => {
    e.preventDefault()
    if (limit !== null) setStep('scan')
  }

  let screen: ReactNode
  if (step === 'verdict' && result && limit !== null) {
    // A valid credential that says "under the limit" is a plain decline; anything else that is not
    // valid says why (untrusted issuer, expired, revoked, not checkable).
    const valid = result.overall === 'VALID'
    screen = (
      <main className="screen verdict">
        <p className="verdict-mark" aria-hidden="true">
          {allowed ? '✓' : '✕'}
        </p>
        <h1 id="page-title" tabIndex={-1}>
          {allowed ? 'Sale allowed' : 'Sale declined'}
        </h1>
        <p className="verdict-line">{allowed ? `The customer is over ${limit}.` : valid ? `The customer is not over ${limit}.` : 'The age proof could not be accepted.'}</p>
        {!allowed && !valid && result.reasons.length > 0 && (
          <ul className="reasons">
            {result.reasons.map((r, i) => (
              <li key={`${r.code}-${i}`}>{reasonText(r)}</li>
            ))}
          </ul>
        )}
        <p className="verdict-note">
          This shows the age proof is genuine and in date. It does not show that the person at the counter is the one it was issued to.
        </p>
        <div className="actions">
          <button
            type="button"
            className="btn btn-light btn-wide"
            onClick={() => {
              setResult(null)
              setStep('scan')
            }}
          >
            Next customer
          </button>
          <button
            type="button"
            className="btn btn-outline-light btn-wide"
            onClick={() => {
              setResult(null)
              setStep('choose')
            }}
          >
            Change age limit
          </button>
        </div>
      </main>
    )
  } else if (step === 'scan' && limit !== null) {
    screen = (
      <main className="screen split">
        <div>
          <h1 id="page-title" tabIndex={-1}>
            Scan the customer’s QR code
          </h1>
          <p className="lede">Age limit for this sale: over {limit}.</p>
          <ol className="how">
            <li>Ask the customer to open their wallet and approve sharing their age.</li>
            <li>Scan the QR code their wallet shows.</li>
          </ol>
          <div className="actions">
            <button type="button" className="btn btn-quiet" onClick={() => setStep('choose')}>
              Change age limit
            </button>
          </div>
        </div>
        <div>
          <Scanner
            qrUrlEnabled={config?.qrUrlEnabled ?? false}
            onResult={(r) => {
              setResult(r)
              setStep('verdict')
            }}
          />
        </div>
      </main>
    )
  } else {
    screen = (
      <main className="screen split">
        <div>
          <h1 id="page-title" tabIndex={-1}>
            Check a customer’s age
          </h1>
          <p className="lede">Pick the age limit for this sale. The customer approves sharing in their own wallet, then you scan the QR code it shows.</p>
          <dl className="share">
            <div>
              <dt>You see</dt>
              <dd>Sale allowed or sale declined.</dd>
            </div>
            <div>
              <dt>Nobody sees</dt>
              <dd>The customer’s date of birth, name or ID number.</dd>
            </div>
          </dl>
        </div>
        <div>
          {schema.status === 'loading' && (
            <p className="status" role="status">
              Loading…
            </p>
          )}
          {schema.status === 'unconfigured' && (
            <p className="notice notice-bad" role="alert">
              This verifier has no age credential configured. Set SCHEMA_BASE_URL and AGE_SCHEMA_ID, then reload the page.
            </p>
          )}
          {schema.status === 'unusable' && (
            <p className="notice notice-bad" role="alert">
              The configured credential cannot be asked for one age at a time. It needs an SD-JWT format, a vct and age_over_NN fields.
            </p>
          )}
          {schema.status === 'error' && (
            <p className="notice notice-bad" role="alert">
              {errorText(schema.error)}
            </p>
          )}
          {schema.status === 'ready' && (
            <form onSubmit={start}>
              <fieldset>
                <legend>Age limit for this sale</legend>
                {schema.thresholds.map((n) => (
                  <label key={n} className="opt" htmlFor={`limit-${n}`}>
                    <input id={`limit-${n}`} type="radio" name="limit" checked={limit === n} onChange={() => setPicked(n)} />
                    <span>Over {n}</span>
                  </label>
                ))}
              </fieldset>
              <button type="submit" className="btn btn-amber btn-wide">
                Start check
              </button>
            </form>
          )}
        </div>
      </main>
    )
  }

  return <div className={`counter ${step === 'verdict' ? (allowed ? 'counter-yes' : 'counter-no') : ''}`}>{screen}</div>
}
