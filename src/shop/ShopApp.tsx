import { useEffect, useRef, useState } from 'react'
import { getConfig } from '../api'
import { isAbort } from '../errors'
import AgeGate from './AgeGate'
import BagPage from './Bag'
import Done from './Done'
import { PRODUCTS, SAMPLE_BAG, requiredAge, type Bag } from './products'

type Step = 'bag' | 'age' | 'done'

// Brightwater, a demo online shop, reduced to the part that matters: a bag with two items, the
// age check done through the Sunbird RC verifier, then the order. In memory only; a reload starts over.
export default function ShopApp() {
  const [step, setStep] = useState<Step>('bag')
  const [bag, setBag] = useState<Bag>(SAMPLE_BAG)
  const [verifiedAge, setVerifiedAge] = useState<number | null>(null)
  // undefined = still loading the verifier's configuration; null = no age schema is configured.
  const [schemaId, setSchemaId] = useState<string | null | undefined>(undefined)
  const firstStep = useRef(true)

  useEffect(() => {
    const ctrl = new AbortController()
    getConfig(ctrl.signal)
      .then((c) => setSchemaId(c.ageSchemaId))
      .catch((err: unknown) => {
        if (!isAbort(err)) setSchemaId(null)
      })
    return () => ctrl.abort()
  }, [])

  // A new page starts at the top with its heading focused, so it is announced.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false
      return
    }
    window.scrollTo(0, 0)
    document.getElementById('page-title')?.focus()
  }, [step])

  const age = requiredAge(bag)

  const checkout = () => {
    setVerifiedAge(null)
    setStep(age > 0 ? 'age' : 'done')
  }

  // The shopper drops the age-restricted item instead of proving their age.
  const removeRestricted = () => {
    setBag(Object.fromEntries(PRODUCTS.filter((p) => p.minAge === 0).map((p) => [p.id, bag[p.id] ?? 0])))
    setStep('bag')
  }

  const restart = () => {
    setBag(SAMPLE_BAG)
    setVerifiedAge(null)
    setStep('bag')
  }

  const labels = age > 0 ? ['Bag', 'Age check', 'Order placed'] : ['Bag', 'Order placed']
  const current = step === 'bag' ? 0 : step === 'age' ? 1 : labels.length - 1

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <main id="main" className="page">
        <ol className="steps" aria-label="Checkout progress">
          {labels.map((label, i) => (
            <li key={label} aria-current={i === current ? 'step' : undefined} className={i < current ? 'is-done' : undefined}>
              {label}
              {i < current && <span className="visually-hidden"> (completed)</span>}
            </li>
          ))}
        </ol>

        {step === 'bag' && <BagPage bag={bag} onCheckout={checkout} onRestore={restart} />}
        {step === 'age' && (
          <AgeGate
            schemaId={schemaId}
            required={age}
            onBack={() => setStep('bag')}
            onRemoveRestricted={removeRestricted}
            onVerified={(verified) => {
              setVerifiedAge(verified)
              setStep('done')
            }}
          />
        )}
        {step === 'done' && <Done bag={bag} verifiedAge={verifiedAge} onRestart={restart} />}
      </main>

      <footer className="foot page">
        <p>Brightwater is a demo shop for the Sunbird RC age check. Nothing is stored and nothing is charged.</p>
      </footer>
    </>
  )
}
