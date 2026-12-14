import type { CSSProperties } from 'react'

export type View = 'ecommerce' | 'retail' | 'service'

interface Info {
  title: string
  blurb: string
  steps: string[]
  facts: { label: string; value: string }[]
}

// What each use case shows before it starts: the steps the person goes through, and who does what.
const INFO: Record<View, Info> = {
  ecommerce: {
    title: 'Restricted e-commerce',
    blurb: 'Buying an age-restricted product online.',
    steps: ['Checkout', 'Verify age', 'Scan the QR code', 'Consent in the wallet', 'Done'],
    facts: [
      { label: 'Verifier', value: 'The online retailer' },
      { label: 'Validated by', value: 'The retailer, using the Sunbird RC verifier' },
      { label: 'Shared', value: 'Only the age threshold for the purchase' },
      { label: 'Privacy', value: 'The seller never sees date of birth, name or identity' },
    ],
  },
  retail: {
    title: 'Retail shop',
    blurb: 'Buying tobacco or alcohol in a physical store.',
    steps: ['The citizen consents in their wallet', 'The assistant scans the QR code', 'The age check service confirms', 'Sale allowed or declined'],
    facts: [
      { label: 'Verifier', value: 'The shop owner' },
      { label: 'Validated by', value: 'A third-party age verification service (VaaS)' },
      { label: 'Shared', value: 'The credential goes to the service, only yes or no goes to the shop' },
      { label: 'Privacy', value: 'No technical burden for the shop owner' },
    ],
  },
  service: {
    title: 'Age-gated online service',
    blurb: 'Registering for gaming, restricted content or apps.',
    steps: ['Enter your details', 'Verify age', 'Scan the QR code and consent in the wallet', 'Account created'],
    facts: [
      { label: 'Verifier', value: 'The online platform' },
      { label: 'Validated by', value: 'The platform, using the Sunbird RC verifier' },
      { label: 'Shared', value: 'Only the required threshold' },
      { label: 'Privacy', value: 'The platform never sees date of birth or identity' },
    ],
  },
}

// Button colour per use case, matching the look of its own screens.
const ACCENT: Record<View, { bg: string; ink: string }> = {
  ecommerce: { bg: '#2447d1', ink: '#ffffff' },
  retail: { bg: '#ffb400', ink: '#0f2a2b' },
  service: { bg: '#5b2ee6', ink: '#ffffff' },
}

export default function Intro({ view, onStart }: { view: View; onStart: () => void }) {
  const info = INFO[view]
  const accent = ACCENT[view]
  return (
    <main className="uc-intro" style={{ '--accent': accent.bg, '--accent-ink': accent.ink } as CSSProperties}>
      <div className="uc-intro-in">
        <section aria-labelledby="page-title">
          <h1 id="page-title" tabIndex={-1}>
            {info.title}
          </h1>
          <p className="uc-lede">{info.blurb}</p>
          <h2>The flow</h2>
          <ol className="uc-flow">
            {info.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="who-title">
          <h2 id="who-title">Who does what</h2>
          <dl className="uc-facts">
            {info.facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
          <button type="button" className="uc-start" onClick={onStart}>
            Start
          </button>
        </section>
      </div>
    </main>
  )
}
