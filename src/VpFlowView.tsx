import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { useI18n } from './i18n/i18n'
import { useShowResult } from './resultPage'
import type { VpState } from './useVpFlow'

// Only a wallet link is made tappable; anything else from upstream is shown as text only.
const WALLET_LINK = /^openid4vp:\/\//i
// Capacity of the largest QR code (version 40) at error-correction level M, in bytes.
const QR_MAX_BYTES = 2331

// Seconds left until `expiresAt`, ticking once a second; null when there is no expiry to show.
// The first tick runs right away so a countdown that starts long after mount is correct at once.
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

// Not announced: a live region would read out a number every second. Only the expiry is an alert.
function Countdown({ left }: { left: number }) {
  const { t } = useI18n()
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <p className="muted" aria-live="off">
      {t('present.expiresIn')} <span className="mono">{time}</span>
    </p>
  )
}

// What a presentation request shows after it is started: progress, error, the QR to scan, then
// the wallet's answer. Shared by the "Request a presentation" and "Build request" tabs. It is a
// polite live region so a screen reader announces each change.
export default function VpFlowView({ state, reset, ageThreshold }: { state: VpState; reset: () => void; ageThreshold: number }) {
  const { t, errorText, reasonText } = useI18n()
  useShowResult(state.status === 'done' ? state.result : undefined, true, ageThreshold)
  const urlRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const left = useSecondsLeft(state.status === 'ready' ? state.expiresAt : undefined)
  const expired = left === 0
  // One QR code holds at most 2331 bytes at error-correction level M. A request with many fields
  // is longer; drawing it would throw, so the link and the wallet button are the way in instead.
  const qrTooLarge = state.status === 'ready' && new TextEncoder().encode(state.link).length > QR_MAX_BYTES

  // When the request is ready, move focus to the QR block (the Request button has just become
  // disabled, so focus would otherwise be lost) and, when the columns are stacked and the QR lands
  // below the form, scroll it into view.
  useEffect(() => {
    if (state.status !== 'ready') return
    const box = boxRef.current
    if (!box) return
    box.focus({ preventScroll: true })
    if (window.matchMedia('(max-width: 60rem)').matches) {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      box.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
    }
  }, [state.status])
  // 'copied' and 'manual' are announced through the polite live region below.
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle')

  // Without the Clipboard API (plain http, old browsers) select the text so the user can copy it.
  const copyLink = (link: string) => {
    const manual = () => {
      urlRef.current?.select()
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

  return (
    <div className="status-region" aria-live="polite">
      {state.status === 'idle' && (
        <section className="card how-card" aria-labelledby="how-title">
          <h3 id="how-title">{t('present.howTitle')}</h3>
          <ol className="how">
            <li>{t('present.how1')}</li>
            <li>{t('present.how2')}</li>
            <li>{t('present.how3')}</li>
          </ol>
        </section>
      )}
      {state.status === 'loading' && (
        <p className="muted">
          <span className="spinner" aria-hidden="true" /> {t('present.preparing')}
        </p>
      )}
      {state.status === 'error' && (
        <p className="error" role="alert">
          {errorText(state.error)}{' '}
          <button type="button" className="link-button" onClick={reset}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {state.status === 'ready' && (
        <div
          className={`qr-box${expired ? ' is-expired' : ''}`}
          ref={boxRef}
          tabIndex={-1}
          role="group"
          aria-labelledby="qr-intro"
        >
          <p id="qr-intro">{t('present.scan')}</p>
          {qrTooLarge ? (
            <p className="notice">{t('present.qrTooLarge')}</p>
          ) : (
            <div className="qr" role="img" aria-label={t('present.qrAlt')} aria-hidden={expired}>
              <QRCodeSVG value={state.link} size={280} marginSize={2} level="M" />
            </div>
          )}
          {!expired && WALLET_LINK.test(state.link) && (
            <p>
              <a className="button open-wallet" href={state.link}>
                {t('present.openWallet')}
              </a>
            </p>
          )}
          {!expired && (
            <div className="link-box">
              <label htmlFor="request-url">{t('present.requestUrl')}</label>
              <div className="row">
                <input
                  id="request-url"
                  ref={urlRef}
                  type="text"
                  readOnly
                  spellCheck={false}
                  className="grow mono"
                  value={state.link}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" className="button button-secondary" onClick={() => copyLink(state.link)}>
                  {copy === 'copied' ? t('present.copied') : t('present.copy')}
                </button>
              </div>
              <span className="visually-hidden" role="status">
                {copy === 'copied' ? t('present.copied') : copy === 'manual' ? t('present.copyManual') : ''}
              </span>
              {copy === 'manual' && <p className="muted">{t('present.copyManual')}</p>}
            </div>
          )}
          {!expired && (
            <p className="muted">
              <span className="spinner" aria-hidden="true" /> {t('present.waiting')}
            </p>
          )}
          {left !== null &&
            (expired ? (
              <p className="error" role="alert">
                {t('present.expired')}
              </p>
            ) : (
              <Countdown left={left} />
            ))}
          <p>
            <button type="button" className="button button-secondary" onClick={reset}>
              {expired ? t('present.another') : t('present.cancel')}
            </button>
          </p>
        </div>
      )}
      {(state.status === 'declined' || state.status === 'expired') && (
        <div className="error" role="alert">
          <p>{state.reasons.map((r) => reasonText(r)).join(' ')}</p>
          {/* The wallet's own words: untrusted, rendered as plain text and quoted. */}
          {state.reasons.map((r) =>
            r.detail ? (
              <p key={r.code} className="detail">
                {t('present.walletSaid')} <q>{r.detail}</q>
              </p>
            ) : null,
          )}
        </div>
      )}
    </div>
  )
}
