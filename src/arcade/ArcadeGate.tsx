import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { ageField, ageVerdict } from '../../server/src/age'
import { useI18n } from '../i18n/i18n'
import { useAgeSchema } from '../shop/useAgeSchema'
import { useVpFlow } from '../useVpFlow'

// Only a wallet link is made tappable; anything else from upstream is shown as text only.
const WALLET_LINK = /^openid4vp:\/\//i
// Capacity of the largest QR code (version 40) at error-correction level M, in bytes.
const QR_MAX_BYTES = 2331

type Style = 'dcql' | 'pex'
const STYLE_NAME: Record<Style, string> = { dcql: 'DCQL', pex: 'Presentation Exchange' }

function useSecondsLeft(expiresAt: number | undefined): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (expiresAt === undefined) return
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const id = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(id)
    }
  }, [expiresAt])
  return expiresAt === undefined ? null : Math.max(0, Math.ceil((expiresAt - now) / 1000))
}

// The platform's age check: the player picks the age and the request format, the platform shows a
// request QR, the player's wallet asks them to consent to sharing one fact, and the answer comes
// back. Only an answer the verifier calls valid AND that says the person is old enough (and at
// least the platform's required age) lets registration continue.
export default function ArcadeGate({
  schemaId,
  required,
  title,
  onVerified,
}: {
  // undefined = the verifier's configuration is still loading; null = no age schema is configured.
  schemaId: string | null | undefined
  required: number
  title: string
  onVerified: (age: number) => void
}) {
  const { errorText, reasonText } = useI18n()
  const schema = useAgeSchema(schemaId)
  const { state, start, reset } = useVpFlow()
  const [style, setStyle] = useState<Style>('dcql')
  const [picked, setPicked] = useState<number | null>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle')
  const linkRef = useRef<HTMLInputElement>(null)
  const outcomeRef = useRef<HTMLHeadingElement>(null)

  // Preselected: the smallest age the credential offers that covers the title's rating.
  const fit = schema.status === 'ready' ? schema.thresholds.find((n) => n >= required) : undefined
  const threshold = picked ?? fit
  const shown = threshold ?? required

  const begin = useCallback(
    (query: Style) => {
      if (schema.status !== 'ready' || threshold === undefined) return
      start({ schemaRequest: { schemaRef: { id: schemaId as string }, format: schema.format, query, fields: [ageField(threshold)] } })
    },
    [schema, threshold, schemaId, start],
  )

  const left = useSecondsLeft(state.status === 'ready' ? state.expiresAt : undefined)
  const expired = left === 0
  const qrTooLarge = state.status === 'ready' && new TextEncoder().encode(state.link).length > QR_MAX_BYTES

  // An answer replaces the QR; move focus to it so it is read out.
  useEffect(() => {
    if (state.status === 'done' || state.status === 'declined' || state.status === 'expired' || state.status === 'error') outcomeRef.current?.focus()
  }, [state.status])

  const copyLink = (link: string) => {
    const manual = () => {
      linkRef.current?.select()
      setCopy('manual')
    }
    if (!navigator.clipboard) return manual()
    navigator.clipboard.writeText(link).then(
      () => {
        setCopy('copied')
        setTimeout(() => setCopy('idle'), 2000)
      },
      manual,
    )
  }

  const allowed = state.status === 'done' && threshold !== undefined ? ageVerdict(state.result, threshold) : false

  const unavailable = (heading: string, body: string): ReactNode => (
    <section className="outcome outcome-no" aria-labelledby="outcome-title">
      <h2 id="outcome-title">{heading}</h2>
      <p>{body}</p>
    </section>
  )

  const problem = (heading: string, body: string, reasons: string[] = []): ReactNode => (
    <section className="outcome outcome-no" aria-labelledby="outcome-title">
      <h2 id="outcome-title" ref={outcomeRef} tabIndex={-1}>
        {heading}
      </h2>
      <p>{body}</p>
      {reasons.length > 0 && (
        <ul>
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={reset}>
          Change the check and try again
        </button>
      </div>
    </section>
  )

  const choose = (
    <form
      className="card"
      aria-labelledby="choose-title"
      onSubmit={(e) => {
        e.preventDefault()
        begin(style)
      }}
    >
      <h2 id="choose-title">Set up the check</h2>
      <fieldset>
        <legend>Minimum age to check</legend>
        {schema.status === 'ready' &&
          schema.thresholds.map((n) => (
            <label key={n} className="opt" htmlFor={`age-${n}`}>
              <input id={`age-${n}`} type="radio" name="age" checked={threshold === n} onChange={() => setPicked(n)} />
              <span>Over {n}</span>
            </label>
          ))}
      </fieldset>
      <fieldset>
        <legend>Request format</legend>
        {(['dcql', 'pex'] as const).map((q) => (
          <label key={q} className="opt" htmlFor={`style-${q}`}>
            <input id={`style-${q}`} type="radio" name="style" checked={style === q} onChange={() => setStyle(q)} />
            <span>{STYLE_NAME[q]}</span>
          </label>
        ))}
      </fieldset>
      <button type="submit" className="btn btn-primary btn-wide" disabled={threshold === undefined}>
        Create request
      </button>
    </form>
  )

  const preparing = (
    <p className="status" role="status">
      Preparing your request…
    </p>
  )

  let side: ReactNode
  if (schema.status === 'loading') side = preparing
  else if (schema.status === 'unconfigured')
    side = unavailable('Age check unavailable', 'This verifier has no age credential configured. Set SCHEMA_BASE_URL and AGE_SCHEMA_ID, then reload the page.')
  else if (schema.status === 'unusable')
    side = unavailable('Age check unavailable', 'The configured credential cannot be asked for one age at a time. It needs an SD-JWT format, a vct and age_over_NN fields.')
  else if (schema.status === 'error') side = unavailable('Age check unavailable', errorText(schema.error))
  else if (state.status === 'idle') side = choose
  else if (state.status === 'loading') side = preparing
  else if (state.status === 'error') side = problem('We could not start the check', errorText(state.error))
  else if (state.status === 'declined') side = problem('Nothing was shared', state.reasons.map((r) => reasonText(r)).join(' '))
  else if (state.status === 'expired') side = problem('The request timed out', state.reasons.map((r) => reasonText(r)).join(' '))
  else if (state.status === 'done') {
    if (allowed && shown < required) {
      side = problem(`You are over ${shown}, but registration needs over ${required}`, `Check again for over ${required}.`)
    } else if (allowed) {
      side = (
        <section className="outcome outcome-ok" aria-labelledby="outcome-title">
          <h2 id="outcome-title" ref={outcomeRef} tabIndex={-1}>
            Age confirmed: over {shown}
          </h2>
          <p>Your wallet shared that one fact. We did not receive your date of birth, name or ID number.</p>
          <div className="actions">
            <button type="button" className="btn btn-primary btn-wide" onClick={() => onVerified(shown)}>
              Create my account
            </button>
          </div>
        </section>
      )
    } else {
      const valid = state.result.overall === 'VALID'
      side = problem(
        valid ? `Your credential says you are not over ${shown}` : 'We could not confirm your age',
        valid ? `Registration needs you to be over ${required}.` : 'The credential could not be accepted.',
        valid ? [] : state.result.reasons.map((r) => reasonText(r)),
      )
    }
  } else if (state.status === 'ready') {
    side = (
      <div className="card scan" role="group" aria-labelledby="scan-title">
        <h2 id="scan-title">Scan with your wallet</h2>
        {qrTooLarge ? (
          <p>This request is too long for a QR code. Use the link below.</p>
        ) : (
          <div className={`finder${expired ? ' is-expired' : ''}`} role="img" aria-label="QR code holding the age request. Scan it with your wallet app.">
            <QRCodeSVG value={state.link} size={216} marginSize={0} level="M" fgColor="#1B1240" bgColor="#FFFFFF" />
          </div>
        )}
        {!expired && WALLET_LINK.test(state.link) && (
          <a className="btn btn-primary btn-wide" href={state.link}>
            Open in wallet on this device
          </a>
        )}
        {expired ? (
          <>
            <p role="alert">This request has expired.</p>
            <button type="button" className="btn btn-primary btn-wide" onClick={() => begin(style)}>
              Start a new request
            </button>
          </>
        ) : (
          <>
            <p className="small" role="status">
              <span className="spinner" aria-hidden="true" /> Waiting for your wallet…
            </p>
            {left !== null && (
              <p className="small" aria-live="off">
                Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </p>
            )}
          </>
        )}
        <details className="more">
          <summary>Trouble scanning?</summary>
          <label htmlFor="request-link">Request link</label>
          <div className="row">
            <input id="request-link" ref={linkRef} type="text" readOnly spellCheck={false} value={state.link} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn-quiet" onClick={() => copyLink(state.link)}>
              {copy === 'copied' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="visually-hidden" role="status">
            {copy === 'copied' ? 'Link copied' : copy === 'manual' ? 'Select the link and copy it manually.' : ''}
          </p>
          <p className="small">
            This request asks for over {shown} using {STYLE_NAME[style]}. A wallet that does not respond may need the other format.
          </p>
          <button type="button" className="btn btn-quiet" onClick={reset}>
            Change age or format
          </button>
        </details>
      </div>
    )
  }

  return (
    <div className="gate">
      <section aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Register: confirm you are over {shown}
        </h1>
        <p className="lede">
          To register for {title} you must be over {required}. Your wallet asks you to consent to sharing one fact, and nothing else.
        </p>
        <dl className="share">
          <div>
            <dt>The platform receives</dt>
            <dd>Only that you are over {shown}.</dd>
          </div>
          <div>
            <dt>The platform never sees</dt>
            <dd>Your date of birth, name or ID number.</dd>
          </div>
        </dl>
        <ol className="how">
          <li>Open your wallet app and choose scan.</li>
          <li>Scan the code on this page.</li>
          <li>Read what is being shared, then consent.</li>
        </ol>
      </section>
      <div>{side}</div>
    </div>
  )
}
