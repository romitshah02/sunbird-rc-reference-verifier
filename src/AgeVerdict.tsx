import type { VerifyResult } from '../server/src/types'
import { ageVerdict } from '../server/src/age'
import { useI18n } from './i18n/i18n'

// The Age check result page: allowed or not allowed for one threshold, and nothing else. No
// claims, no checks table. `presentation` is false for a scanned credential, which is not bound to
// its holder; the page says so.
export default function AgeVerdict({ result, presentation, threshold }: { result: VerifyResult; presentation: boolean; threshold: number }) {
  const { t, reasonText } = useI18n()
  const allowed = ageVerdict(result, threshold)

  return (
    <section className="result" aria-labelledby="age-verdict-title">
      <div className={`verdict ${allowed ? 'verdict-valid' : 'verdict-invalid'}`}>
        <span className="verdict-symbol" aria-hidden="true">
          {allowed ? '✓' : '✗'}
        </span>
        <div>
          <p id="age-verdict-title" className="verdict-title">
            {allowed ? t('age.allowed') : t('age.notAllowed')}
          </p>
          <p className="verdict-note">{allowed ? t('age.allowedNote', { n: threshold }) : t('age.notAllowedNote', { n: threshold })}</p>
          {!allowed && result.reasons.length > 0 && (
            <ul className="reasons verdict-note">
              {result.reasons.map((r, i) => (
                <li key={`${r.code}-${i}`}>{reasonText(r)}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {!presentation && <p className="notice">{t('age.notBound')}</p>}
    </section>
  )
}
