import type { CSSProperties } from 'react'

export type View = 'ecommerce' | 'retail' | 'service'

// The steps each use case goes through, shown on its first page.
const STEPS: Record<View, string[]> = {
  ecommerce: ['Checkout', 'Verify age', 'Scan the QR code', 'Consent in the wallet', 'Done'],
  retail: ['The citizen consents in their wallet', 'The assistant scans the QR code', 'The age check service confirms', 'Sale allowed or declined'],
  service: ['Enter your details', 'Verify age', 'Scan the QR code and consent in the wallet', 'Account created'],
}

// Number colour per use case, matching the look of its own screens.
const ACCENT: Record<View, { bg: string; ink: string }> = {
  ecommerce: { bg: '#2447d1', ink: '#ffffff' },
  retail: { bg: '#ffb400', ink: '#0f2a2b' },
  service: { bg: '#5b2ee6', ink: '#ffffff' },
}

export default function Flow({ view }: { view: View }) {
  const accent = ACCENT[view]
  return (
    <section className="uc-flowbox" aria-labelledby="flow-title" style={{ '--accent': accent.bg, '--accent-ink': accent.ink } as CSSProperties}>
      <h2 id="flow-title">The flow</h2>
      <ol className="uc-flow">
        {STEPS[view].map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  )
}
