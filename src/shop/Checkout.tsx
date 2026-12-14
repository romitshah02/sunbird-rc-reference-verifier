import { useState, type FormEvent } from 'react'
import { Summary } from './Bag'
import type { Bag } from './products'

export interface Customer {
  name: string
  email: string
  address: string
  city: string
  postcode: string
}

export const EMPTY_CUSTOMER: Customer = { name: '', email: '', address: '', city: '', postcode: '' }

const FIELDS: { key: keyof Customer; label: string; autoComplete: string; type?: string }[] = [
  { key: 'name', label: 'Full name', autoComplete: 'name' },
  { key: 'email', label: 'Email', autoComplete: 'email', type: 'email' },
  { key: 'address', label: 'Street address', autoComplete: 'street-address' },
  { key: 'city', label: 'Town or city', autoComplete: 'address-level2' },
  { key: 'postcode', label: 'Postcode', autoComplete: 'postal-code' },
]

type Errors = Partial<Record<keyof Customer, string>>

function validate(c: Customer): Errors {
  const errors: Errors = {}
  for (const f of FIELDS) if (!c[f.key].trim()) errors[f.key] = `Enter your ${f.label.toLowerCase()}.`
  if (!errors.email && !/^\S+@\S+\.\S+$/.test(c.email.trim())) errors.email = 'Enter an email address like name@example.com.'
  return errors
}

// Delivery details. The button says what comes next: the age check, or placing the order when
// nothing in the bag has an age limit.
export default function Checkout({
  bag,
  initial,
  needsAge,
  onContinue,
  onBack,
}: {
  bag: Bag
  initial: Customer
  needsAge: boolean
  onContinue: (customer: Customer) => void
  onBack: () => void
}) {
  const [values, setValues] = useState<Customer>(initial)
  const [errors, setErrors] = useState<Errors>({})

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found = validate(values)
    setErrors(found)
    const first = FIELDS.find((f) => found[f.key])
    if (first) return document.getElementById(`f-${first.key}`)?.focus()
    onContinue({ name: values.name.trim(), email: values.email.trim(), address: values.address.trim(), city: values.city.trim(), postcode: values.postcode.trim() })
  }

  const errorCount = Object.keys(errors).length

  return (
    <div className="two-col">
      <section aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Where should we deliver?
        </h1>
        <form onSubmit={submit} noValidate>
          {errorCount > 0 && (
            <p className="form-error" role="alert">
              {errorCount === 1 ? 'One field needs fixing.' : `${errorCount} fields need fixing.`} Check the messages below.
            </p>
          )}
          {FIELDS.map((f) => (
            <div key={f.key} className="field">
              <label htmlFor={`f-${f.key}`}>{f.label}</label>
              <input
                id={`f-${f.key}`}
                type={f.type ?? 'text'}
                value={values[f.key]}
                autoComplete={f.autoComplete}
                required
                aria-required="true"
                aria-invalid={!!errors[f.key]}
                aria-describedby={errors[f.key] ? `f-${f.key}-error` : undefined}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
              {errors[f.key] && (
                <p id={`f-${f.key}-error`} className="field-error">
                  {errors[f.key]}
                </p>
              )}
            </div>
          ))}
          <div className="actions">
            <button type="submit" className="btn btn-primary btn-wide">
              {needsAge ? 'Continue to age check' : 'Place order'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={onBack}>
              Back to bag
            </button>
          </div>
        </form>
      </section>
      <Summary bag={bag} />
    </div>
  )
}
