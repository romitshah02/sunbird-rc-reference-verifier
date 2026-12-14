import type { CheckState, VerifyResult } from '../server/src/types'
import { CHECK_NAMES } from '../server/src/types'
import { useI18n } from './i18n/i18n'

// Symbols repeat the state in text, so the result never relies on colour alone.
const STATE_SYMBOL: Record<CheckState, string> = { OK: '✓', FAILED: '✗', NOT_CHECKED: '–', NOT_APPLICABLE: '–' }
const OVERALL_SYMBOL = { VALID: '✓', UNTRUSTED: '?', INVALID: '✗', INCOMPLETE: '!' } as const

function Value({ value }: { value: unknown }) {
  if (value !== null && typeof value === 'object') {
    const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value)
    return (
      <dl className="claims">
        {entries.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <Value value={v} />
            </dd>
          </div>
        ))}
      </dl>
    )
  }
  return <>{String(value)}</>
}

function dateText(iso: string | null, locale: string): string {
  if (!iso) return '–'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale)
}

// The verdict first, then what was shared (claims) and why anything is wrong (reasons, only when
// there are some), then the technical detail (cryptographic checks, issuer trust, credentials) in
// a collapsible section that stays open unless the result is simply valid. Rendered from the BFF
// result only; nothing is stored. `presentation` is set for results of a presentation request;
// otherwise the credential was verified directly, and holder binding does not apply (no request,
// no nonce).
export default function ResultPanel({ result, presentation = false }: { result: VerifyResult; presentation?: boolean }) {
  const { t, lang, reasonText } = useI18n()
  const { overall, checks, trust, reasons, claims, credentials } = result

  const trustKey = trust.trusted === true ? 'trusted' : trust.trusted === false ? 'untrusted' : 'unknown'
  // A failed or incomplete result says why in the verdict itself ("The credential has expired.").
  // Otherwise (VALID, UNTRUSTED) the reasons, if any, stay in their own card below.
  const reasonsInVerdict = (overall === 'INVALID' || overall === 'INCOMPLETE') && reasons.length > 0
  const reasonItems = reasons.map((r, i) => (
    <li key={`${r.code}-${i}`}>
      {reasonText(r)}
      {r.detail && r.code !== 'CHECK_NOT_CHECKED' && <code className="detail"> {r.detail}</code>}
    </li>
  ))
  const hasClaims = !!claims && Object.keys(claims).length > 0

  return (
    <section className="result" aria-labelledby="result-title">
      <h2 id="result-title" className="visually-hidden">
        {t('result.title')}
      </h2>

      <div className={`verdict verdict-${overall.toLowerCase()}`}>
        <span className="verdict-symbol" aria-hidden="true">
          {OVERALL_SYMBOL[overall]}
        </span>
        <div>
          <p className="verdict-title">{t(`overall.${overall}`)}</p>
          {reasonsInVerdict ? (
            <ul className="reasons verdict-note">{reasonItems}</ul>
          ) : (
            <p className="verdict-note">{t(`overall.${overall}.note`)}</p>
          )}
        </div>
      </div>

      {hasClaims && (
        <section className="card" aria-labelledby="claims-title">
          <h3 id="claims-title">{t('claims.title')}</h3>
          <Value value={claims} />
        </section>
      )}

      {reasons.length > 0 && !reasonsInVerdict && (
        <section className="card" aria-labelledby="reasons-title">
          <h3 id="reasons-title">{t('reasons.title')}</h3>
          <ul className="reasons">{reasonItems}</ul>
        </section>
      )}

      <details className="details" open={overall !== 'VALID'}>
        <summary>{t('details.title')}</summary>

        <section className="card" aria-labelledby="crypto-title">
          <h3 id="crypto-title">{t('crypto.title')}</h3>
          <p>{result.cryptographicallyValid ? t('crypto.valid') : t('crypto.invalid')}</p>
          <ul className="checks">
            {CHECK_NAMES.map((name) => (
              <li key={name} className={`check check-${checks[name].toLowerCase()}`}>
                <span>{t(`check.${name}`)}</span>
                <span className="check-state">
                  <span aria-hidden="true">{STATE_SYMBOL[checks[name]]} </span>
                  {name === 'holderBinding' && !presentation && checks[name] === 'NOT_CHECKED'
                    ? t('check.holderBinding.direct')
                    : t(`state.${checks[name]}`)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card" aria-labelledby="trust-title">
          <h3 id="trust-title">{t('trust.title')}</h3>
          <p className={`trust trust-${trustKey}`}>{t(`trust.${trustKey}`)}</p>
          <p className="muted">{t(`trust.${trustKey}Note`)}</p>
          <dl className="claims">
            {trust.issuer && (
              <div>
                <dt>{t('trust.issuer')}</dt>
                <dd className="mono">{trust.issuer}</dd>
              </div>
            )}
            {trust.name && (
              <div>
                <dt>{t('trust.name')}</dt>
                <dd>{trust.name}</dd>
              </div>
            )}
          </dl>
        </section>

        {credentials && credentials.length > 0 && (
          <section className="card" aria-labelledby="creds-title">
            <h3 id="creds-title">{t('credentials.title')}</h3>
            <ul className="cred-list">
              {credentials.map((c, i) => (
                <li key={i} className="cred">
                  <p className="cred-head">
                    <strong className="mono">{c.type ?? t('common.unknown')}</strong> <span className="muted">{c.format}</span>
                  </p>
                  <dl className="claims">
                    <div>
                      <dt>{t('trust.issuer')}</dt>
                      <dd className="mono">{c.issuer ?? '–'}</dd>
                    </div>
                    <div>
                      <dt>{t('credentials.validFrom')}</dt>
                      <dd>{dateText(c.validFrom, lang)}</dd>
                    </div>
                    <div>
                      <dt>{t('credentials.validUntil')}</dt>
                      <dd>{dateText(c.validUntil, lang)}</dd>
                    </div>
                    <div>
                      <dt>{t('credentials.trusted')}</dt>
                      <dd>{c.trusted === null ? t('common.unknown') : c.trusted ? t('common.yes') : t('common.no')}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        )}
      </details>
    </section>
  )
}
