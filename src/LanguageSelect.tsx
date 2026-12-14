import { LANGS, useI18n, type Lang } from './i18n/i18n'

// One dropdown for the whole app. `allowed` (from /api/config) limits the choices; undefined
// shows every language.
export default function LanguageSelect({ allowed }: { allowed?: string[] }) {
  const { lang, setLang, t } = useI18n()
  const options = LANGS.filter((l) => !allowed?.length || allowed.includes(l.code) || l.code === lang)
  return (
    <select
      className="ls-select"
      value={lang}
      aria-label={t('lang.label')}
      onChange={(e) => setLang(e.target.value as Lang)}
    >
      {options.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  )
}
