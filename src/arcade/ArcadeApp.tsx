import { useEffect, useRef, useState, type FormEvent } from 'react'
import { getConfig } from '../api'
import { isAbort } from '../errors'
import Flow from '../Flow'
import ArcadeGate from './ArcadeGate'

type Step = 'details' | 'verify' | 'done'

const TITLE = 'Nightfall Arena'
const RATING = 18

interface Details {
  displayName: string
  email: string
  username: string
  password: string
}

const EMPTY: Details = { displayName: '', email: '', username: '', password: '' }

// Account details asked after the age check. No date of birth: the age proof already answered it.
const FIELDS: { key: keyof Details; label: string; autoComplete: string; type?: string }[] = [
  { key: 'displayName', label: 'Display name', autoComplete: 'nickname' },
  { key: 'email', label: 'Email', autoComplete: 'email', type: 'email' },
  { key: 'username', label: 'Username', autoComplete: 'username' },
  { key: 'password', label: 'Password', autoComplete: 'new-password', type: 'password' },
]

type Errors = Partial<Record<keyof Details, string>>

function validate(d: Details): Errors {
  const errors: Errors = {}
  for (const f of FIELDS) if (!d[f.key].trim()) errors[f.key] = `Enter your ${f.label.toLowerCase()}.`
  if (!errors.email && !/^\S+@\S+\.\S+$/.test(d.email.trim())) errors.email = 'Enter an email address like name@example.com.'
  if (!errors.password && d.password.length < 8) errors.password = 'Use at least 8 characters.'
  return errors
}

// Registration for an age-restricted platform. Step 1 takes the account details; step 2 is the age
// check (the part that matters, in ArcadeGate); the account is created only when the citizen
// passes the threshold. Nothing is stored; no account is really created.
export default function ArcadeApp() {
  const [step, setStep] = useState<Step>('details')
  const [details, setDetails] = useState<Details>(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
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

  const register = (e: FormEvent) => {
    e.preventDefault()
    const found = validate(details)
    setErrors(found)
    const first = FIELDS.find((f) => found[f.key])
    if (first) return document.getElementById(`f-${first.key}`)?.focus()
    setStep('verify')
  }

  const startOver = () => {
    setDetails(EMPTY)
    setErrors({})
    setVerifiedAge(null)
    setStep('details')
  }

  const errorCount = Object.keys(errors).length

  return (
    <main className="page">
      {step === 'verify' && (
        <ArcadeGate
          schemaId={schemaId}
          required={RATING}
          title={TITLE}
          onVerified={(age) => {
            setVerifiedAge(age)
            setStep('done')
          }}
        />
      )}

      {step === 'details' && <Flow view="service" />}
      {step === 'details' && (
        <form className="card details" onSubmit={register} noValidate aria-labelledby="page-title">
          <div>
          <h1 id="page-title" tabIndex={-1}>
            Create your account
          </h1>
          <p className="lede">Enter your details. Next we check that you are over {RATING}, and your account is created only if you are.</p>
          {errorCount > 0 && (
            <p className="form-error" role="alert">
              {errorCount === 1 ? 'One field needs fixing.' : `${errorCount} fields need fixing.`} Check the messages below.
            </p>
          )}
          </div>
          <div className="details-fields">
          {FIELDS.map((f) => (
            <div key={f.key} className="field">
              <label htmlFor={`f-${f.key}`}>{f.label}</label>
              <input
                id={`f-${f.key}`}
                type={f.type ?? 'text'}
                value={details[f.key]}
                autoComplete={f.autoComplete}
                required
                aria-required="true"
                aria-invalid={!!errors[f.key]}
                aria-describedby={errors[f.key] ? `f-${f.key}-error` : undefined}
                onChange={(e) => setDetails({ ...details, [f.key]: e.target.value })}
              />
              {errors[f.key] && (
                <p id={`f-${f.key}-error`} className="field-error">
                  {errors[f.key]}
                </p>
              )}
            </div>
          ))}
          <button type="submit" className="btn btn-primary btn-wide">
            Continue to age check
          </button>
          </div>
        </form>
      )}

      {step === 'done' && (
        <section className="card login" aria-labelledby="page-title">
          <h1 id="page-title" tabIndex={-1}>
            You are registered
          </h1>
          <p className="lede">
            Welcome to {TITLE}, {details.displayName.trim()}. A confirmation is on its way to {details.email.trim()}.
          </p>
          <p>
            We checked one fact in your wallet, that you are over {verifiedAge}. We did not receive your date of birth, name or ID number.
          </p>
          <button type="button" className="btn btn-quiet" onClick={startOver}>
            Register another person
          </button>
        </section>
      )}
    </main>
  )
}
