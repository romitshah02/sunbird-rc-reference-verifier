import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { ageField, ageVerdict } from '../../server/src/age'
import { useI18n } from '../i18n/i18n'
import { useVpFlow } from '../useVpFlow'
import { useAgeSchema } from './useAgeSchema'

// Only a wallet link is made tappable; anything else from upstream is shown as text only.
const WALLET_LINK = /^openid4vp:\/\//i
// Capacity of the largest QR code (version 40) at error-correction level M, in bytes.
const QR_MAX_BYTES = 2331

type Style = 'dcql' | 'pex'
const STYLE_NAME: Record<Style, string> = { dcql: 'DCQL', pex: 'Presentation Exchange' }

// Seconds left until `expiresAt`, ticking once a second; null when there is no expiry to show.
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

// The age check inside checkout: the shop asks the shopper's wallet one question ("are you N or
// over?") through the Sunbird RC verifier, shows the request as a QR tag, and waits for the answer.
// The request starts when the page opens. Only an answer that the verifier calls valid AND that
// says the shopper is old enough lets the order through (see ageVerdict).
export default function AgeGate({
  schemaId,
  required,
  onVerified,
  onBack,
  onRemoveRestricted,
}: {
  // undefined = the verifier's configuration is still loading; null = no age schema is configured.
  schemaId: string | null | undefined
  required: number
  onVerified: (age: number) => void
  onBack: () => void
  onRemoveRestricted: () => void
}) {
  const { errorText, reasonText } = useI18n()
  const schema = useAgeSchema(schemaId)
  const { state, start, reset } = useVpFlow()
  const [style, setStyle] = useState<Style>('dcql')
  const [picked, setPicked] = useState<number | null>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle')
  const linkRef = useRef<HTMLInputElement>(null)
  const outcomeRef = useRef<HTMLHeadingElement>(null)

  // Preselected: the smallest age the credential offers that covers the bag. The shopper may pick
  // any other age the credential declares.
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

  // A panel that cannot be retried (nothing to ask for): no focus move, no actions.
  const unavailable = (title: string, body: string): ReactNode => (
    <section className="outcome outcome-no" aria-labelledby="outcome-title">
      <h2 id="outcome-title">{title}</h2>
      <p>{body}</p>
    </section>
  )

  // A panel for an answer that does not let the order through, with the ways forward.
  const problem = (title: string, body: string, reasons: string[] = []): ReactNode => (
    <section className="outcome outcome-no" aria-labelledby="outcome-title">
      <h2 id="outcome-title" ref={outcomeRef} tabIndex={-1}>
        {title}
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
        <button type="button" className="btn btn-quiet" onClick={onRemoveRestricted}>
          Remove age-restricted bottles
        </button>
      </div>
    </section>
  )

  // The first thing the shopper sees: which age to check and which request format the wallet
  // understands. Nothing is requested until they press the button.
  const choose = (
    <form
      className="choose"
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

  let side: ReactNode
  if (schema.status === 'loading') side = <p className="status" role="status">Preparing your request…</p>
  else if (schema.status === 'unconfigured')
    side = unavailable('Age check unavailable', 'This verifier has no age credential configured. Set SCHEMA_BASE_URL and AGE_SCHEMA_ID, then reload the page.')
  else if (schema.status === 'unusable')
    side = unavailable('Age check unavailable', 'The configured credential cannot be asked for one age at a time. It needs an SD-JWT format, a vct and age_over_NN fields.')
  else if (schema.status === 'error') side = unavailable('Age check unavailable', errorText(schema.error))
  else if (state.status === 'idle') side = choose
  else if (state.status === 'loading') side = <p className="status" role="status">Preparing your request…</p>
  else if (state.status === 'error') side = problem('We could not start the check', errorText(state.error))
  else if (state.status === 'declined') side = problem('Nothing was shared', state.reasons.map((r) => reasonText(r)).join(' '))
  else if (state.status === 'expired') side = problem('The request timed out', state.reasons.map((r) => reasonText(r)).join(' '))
  else if (state.status === 'done') {
    if (allowed && shown < required) {
      // Valid proof, but of a lower age than this bag needs.
      side = problem(`You are ${shown} or over, but this bag needs ${required}`, `Check again for ${required} or over, or remove the item with an age limit.`)
    } else if (allowed) {
      side = (
        <section className="outcome outcome-ok" aria-labelledby="outcome-title">
          <h2 id="outcome-title" ref={outcomeRef} tabIndex={-1}>
            Age confirmed: you are {shown} or over
          </h2>
          <p>Your wallet shared that one fact. We did not receive your date of birth, name or ID number.</p>
          <div className="actions">
            <button type="button" className="btn btn-primary btn-wide" onClick={() => onVerified(shown)}>
              Place order
            </button>
          </div>
        </section>
      )
    } else {
      const valid = state.result.overall === 'VALID'
      side = problem(
        valid ? `Your credential says you are under ${shown}` : 'We could not confirm your age',
        valid ? `This order has bottles for people ${shown} or over.` : 'The credential could not be accepted.',
        valid ? [] : state.result.reasons.map((r) => reasonText(r)),
      )
    }
  } else if (state.status === 'ready') {
    side = (
      <div className="tag" role="group" aria-labelledby="tag-title">
        <span className="tag-hole" aria-hidden="true" />
        <h2 id="tag-title" className="tag-title">
          Scan with your wallet
        </h2>
        {qrTooLarge ? (
          <p className="tag-small">This request is too long for a QR code. Use the link below.</p>
        ) : (
          <div className={`tag-qr${expired ? ' is-expired' : ''}`} role="img" aria-label="QR code holding the age request. Scan it with your wallet app.">
            <QRCodeSVG value={state.link} size={224} marginSize={1} level="M" fgColor="#13204B" bgColor="#FFFFFF" />
          </div>
        )}
        {!expired && WALLET_LINK.test(state.link) && (
          <a className="btn btn-saffron btn-wide" href={state.link}>
            Open in wallet on this device
          </a>
        )}
        {expired ? (
          <>
            <p className="tag-small" role="alert">
              This request has expired.
            </p>
            <button type="button" className="btn btn-saffron btn-wide" onClick={() => begin(style)}>
              Start a new request
            </button>
          </>
        ) : (
          <>
            <p className="tag-small" role="status">
              <span className="spinner" aria-hidden="true" /> Waiting for your wallet…
            </p>
            {left !== null && (
              <p className="tag-small" aria-live="off">
                Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </p>
            )}
          </>
        )}
      </div>
    )
  }

  return (
    <div className="gate">
      <section className="gate-main" aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Confirm you are {shown} or over
        </h1>
        <p className="lede">Your wallet answers one question: is the holder {shown} or over? That is all we ask.</p>

        <dl className="share">
          <div>
            <dt>We receive</dt>
            <dd>Only that you are {shown} or over.</dd>
          </div>
          <div>
            <dt>We never see</dt>
            <dd>Your date of birth, name or ID number.</dd>
          </div>
        </dl>

        <ol className="how">
          <li>Open your wallet app and choose scan.</li>
          <li>Scan the tag on this page.</li>
          <li>Check what is being shared, then approve.</li>
        </ol>

        <div className="actions">
          <button type="button" className="btn btn-quiet" onClick={onBack}>
            Back to bag
          </button>
        </div>
      </section>

      <div className="gate-side">
        {side}
        {state.status === 'ready' && (
          <details className="more">
            <summary>Trouble scanning?</summary>
            <div className="more-body">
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
              <p className="muted">
                This request asks for {shown} or over using {STYLE_NAME[style]}. A wallet that does not respond may need the other format.
              </p>
              <button type="button" className="btn btn-quiet" onClick={reset}>
                Change age or format
              </button>
            </div>
          </details>
        )}
      </div>
    </div>
  )
}
