import { describe, expect, it } from 'vitest'
import { ageThresholds, ageVerdict } from '../src/age.js'
import type { Overall, VerifyResult } from '../src/types.js'

const result = (overall: Overall, claims?: Record<string, unknown>): VerifyResult => ({
  state: 'done',
  overall,
  cryptographicallyValid: overall !== 'INVALID',
  checks: { signature: 'OK', issuerKey: 'OK', validity: 'OK', status: 'OK', holderBinding: 'NOT_CHECKED' },
  trust: { trusted: true, issuer: 'did:web:issuer.example' },
  claims,
  reasons: [],
})

describe('ageVerdict', () => {
  it('allows a valid credential whose flag is true (scanned: top level)', () => {
    expect(ageVerdict(result('VALID', { age_over_18: true, age_over_21: false }), 18)).toBe(true)
  })

  it('allows a valid presentation whose flag is true (grouped by credential query id)', () => {
    expect(ageVerdict(result('VALID', { age_cred: { age_over_18: true } }), 18)).toBe(true)
  })

  it('answers from the flag of the chosen threshold only', () => {
    const r = result('VALID', { age_over_13: true, age_over_18: false })
    expect(ageVerdict(r, 13)).toBe(true)
    expect(ageVerdict(r, 18)).toBe(false)
  })

  it('does not allow a false flag', () => {
    expect(ageVerdict(result('VALID', { age_over_18: false }), 18)).toBe(false)
  })

  it('does not allow when the flag is absent or no claims came back', () => {
    expect(ageVerdict(result('VALID', { age_over_21: true }), 18)).toBe(false)
    expect(ageVerdict(result('VALID'), 18)).toBe(false)
  })

  it('does not allow a flag that is not the boolean true', () => {
    expect(ageVerdict(result('VALID', { age_over_18: 'true' }), 18)).toBe(false)
    expect(ageVerdict(result('VALID', { age_over_18: 1 }), 18)).toBe(false)
  })

  it('does not allow when the same flag appears twice and any copy is not true', () => {
    expect(ageVerdict(result('VALID', { age_over_18: true, other: { age_over_18: false } }), 18)).toBe(false)
  })

  it.each(['UNTRUSTED', 'INCOMPLETE', 'INVALID'] as const)('does not allow a %s result even with a true flag', (overall) => {
    expect(ageVerdict(result(overall, { age_over_18: true }), 18)).toBe(false)
  })
})

describe('ageThresholds', () => {
  it('lists the age_over_NN fields ascending, once each, and ignores other fields', () => {
    const fields = [{ name: 'age_over_21' }, { name: 'name' }, { name: 'age_over_13' }, { name: 'age_over_18' }, { name: 'age_over_18' }, { name: 'age_over_x' }]
    expect(ageThresholds(fields)).toEqual([13, 18, 21])
  })

  it('is empty when the schema has no age fields', () => {
    expect(ageThresholds([{ name: 'name' }])).toEqual([])
  })
})
