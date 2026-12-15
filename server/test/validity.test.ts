import { describe, expect, it } from 'vitest'
import { aggregateStates, checkValidity, combineStates, parseTime } from '../src/validity.js'

const NOW = Date.parse('2026-06-01T12:00:00Z')
const iso = (offsetSeconds: number) => new Date(NOW + offsetSeconds * 1000).toISOString()

describe('parseTime', () => {
  it('reads epoch seconds, epoch milliseconds and ISO strings', () => {
    expect(parseTime(1_780_315_200)).toBe(1_780_315_200_000)
    expect(parseTime(1_780_315_200_000)).toBe(1_780_315_200_000)
    expect(parseTime('1780315200')).toBe(1_780_315_200_000)
    expect(parseTime('2026-06-01T12:00:00Z')).toBe(NOW)
  })
  it('returns null for anything else', () => {
    expect(parseTime('not a date')).toBeNull()
    expect(parseTime(undefined)).toBeNull()
    expect(parseTime({})).toBeNull()
  })
})

describe('checkValidity', () => {
  it('is OK inside the window', () => {
    expect(checkValidity([iso(-3600)], [iso(3600)], NOW, 60).state).toBe('OK')
  })
  it('fails EXPIRED after the skew has passed', () => {
    expect(checkValidity([], [iso(-61)], NOW, 60)).toEqual({ state: 'FAILED', code: 'EXPIRED' })
  })
  it('tolerates expiry within the skew', () => {
    expect(checkValidity([], [iso(-59)], NOW, 60).state).toBe('OK')
  })
  it('fails NOT_YET_VALID before the skew allows', () => {
    expect(checkValidity([iso(61)], [], NOW, 60)).toEqual({ state: 'FAILED', code: 'NOT_YET_VALID' })
    expect(checkValidity([iso(59)], [], NOW, 60).state).toBe('OK')
  })
  it('honours a zero skew', () => {
    expect(checkValidity([], [iso(-1)], NOW, 0).state).toBe('FAILED')
  })
  it('checks every candidate date (JWT exp and vc.validUntil)', () => {
    expect(checkValidity([], [iso(3600), iso(-3600)], NOW, 60).code).toBe('EXPIRED')
  })
  it('a credential with no dates sets no validity period: OK', () => {
    expect(checkValidity([], [], NOW, 60).state).toBe('OK')
    expect(checkValidity([undefined], [null, ''], NOW, 60).state).toBe('OK')
  })
  it('never assumes valid: an unreadable date is NOT_CHECKED', () => {
    expect(checkValidity(['garbage'], [iso(3600)], NOW, 60).state).toBe('NOT_CHECKED')
  })
})

describe('state helpers', () => {
  it('combineStates: FAILED wins, then OK', () => {
    expect(combineStates('OK', 'FAILED')).toBe('FAILED')
    expect(combineStates('NOT_CHECKED', 'OK')).toBe('OK')
    expect(combineStates('NOT_CHECKED', 'NOT_CHECKED')).toBe('NOT_CHECKED')
  })
  it('aggregateStates: empty and mixed are NOT_CHECKED', () => {
    expect(aggregateStates([])).toBe('NOT_CHECKED')
    expect(aggregateStates(['OK', 'OK'])).toBe('OK')
    expect(aggregateStates(['OK', 'NOT_CHECKED'])).toBe('NOT_CHECKED')
    expect(aggregateStates(['OK', 'FAILED'])).toBe('FAILED')
  })
})
