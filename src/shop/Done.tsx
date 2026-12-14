import { useMemo } from 'react'
import { Summary } from './Bag'
import type { Bag } from './products'

// A made-up order number: this is a demo, nothing is sent anywhere.
function orderNumber(): string {
  const n = new Uint16Array(1)
  crypto.getRandomValues(n)
  return `BW-${String(1000 + (n[0] % 9000))}`
}

export default function Done({ bag, verifiedAge, onRestart }: { bag: Bag; verifiedAge: number | null; onRestart: () => void }) {
  const number = useMemo(orderNumber, [])
  return (
    <div className="two-col">
      <section aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Order {number} is placed
        </h1>
        {verifiedAge !== null && (
          <p className="age-note">
            Age confirmed: {verifiedAge} or over. The wallet shared that one fact, so we hold no date of birth, name or ID number for this check.
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onRestart}>
            Start again
          </button>
        </div>
        <p className="muted">This is a Sunbird Rc Demo Application no order is taken nothing is stored.</p>
      </section>
      <Summary bag={bag} />
    </div>
  )
}
