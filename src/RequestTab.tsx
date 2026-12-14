import { useState } from 'react'
import type { PublicConfig } from '../server/src/types'
import BuildTab from './BuildTab'
import { useI18n } from './i18n/i18n'
import PresentTab from './PresentTab'

type Source = 'saved' | 'schema'

// One "Request" tab. The verifier asks the wallet for a presentation either from a saved request
// (a preset from the config, or a custom query) or from a credential schema (pick the fields).
// Each source is its own form with its own request state; switching remounts the other one, so a
// QR or result from the previous source never stays on screen. The schema source is offered only
// when the backend has a schema service configured.
export default function RequestTab({ config }: { config: PublicConfig }) {
  const { t } = useI18n()
  const canBuild = !!config.schemaBuilder
  const [source, setSource] = useState<Source>(config.presets.length > 0 || !canBuild ? 'saved' : 'schema')
  const options: { id: Source; label: string }[] = [
    { id: 'saved', label: t('request.saved') },
    { id: 'schema', label: t('request.schema') },
  ]

  return (
    <>
      {canBuild && (
        <fieldset className="source-choice">
          <legend>{t('request.from')}</legend>
          {options.map((o) => (
            <label key={o.id} className="inline" htmlFor={`source-${o.id}`}>
              <input
                id={`source-${o.id}`}
                type="radio"
                name="request-source"
                checked={source === o.id}
                onChange={() => setSource(o.id)}
              />{' '}
              {o.label}
            </label>
          ))}
        </fieldset>
      )}
      {canBuild && source === 'schema' ? <BuildTab /> : <PresentTab config={config} />}
    </>
  )
}
