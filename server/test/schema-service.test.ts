import { describe, expect, it } from 'vitest'
import { schemaService, type SchemaConfig } from '../src/schema-request.js'
import { hostAllowed } from '../src/ssrf.js'

const cfg = (over: Partial<SchemaConfig> = {}): SchemaConfig => ({
  schemaBaseUrl: 'https://schemas.example.org/api',
  schemaToken: 'secret',
  schemaAllowlist: [],
  allowPrivateNets: false,
  fetchTimeoutMs: 1000,
  maxFetchBytes: 1000,
  ...over,
})

// The error code of whatever the call throws (SchemaError and SsrfError both carry `code`).
const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}

describe('schemaService', () => {
  it('uses the configured service, with its token, when no service is given', () => {
    const svc = schemaService(cfg(), undefined)
    expect(svc.guarded).toBe(false)
    expect(svc.cfg.schemaToken).toBe('secret')
  })

  it('treats the configured service as itself, even with a trailing slash or query', () => {
    expect(schemaService(cfg(), 'https://schemas.example.org/api/?x=1').guarded).toBe(false)
  })

  it('accepts the configured service when it is http or private, because it is named by the admin', () => {
    const local = cfg({ schemaBaseUrl: 'http://localhost:3333' })
    expect(schemaService(local, 'http://localhost:3333').guarded).toBe(false)
  })

  it('refuses a foreign host that is not on the allowlist', () => {
    expect(codeOf(() => schemaService(cfg(), 'https://other.example.com'))).toBe('URL_NOT_ALLOWED')
  })

  it('accepts an allowlisted host, normalises its root, and never gives it the token', () => {
    const svc = schemaService(cfg({ schemaAllowlist: ['other.example.com'] }), 'https://other.example.com/schemas/?x=1#y')
    expect(svc.guarded).toBe(true)
    expect(svc.cfg.schemaBaseUrl).toBe('https://other.example.com/schemas')
    expect(svc.cfg.schemaToken).toBeNull()
  })

  it('"*" allows any public host', () => {
    const svc = schemaService(cfg({ schemaAllowlist: ['*'] }), 'https://anything.example.net')
    expect(svc.guarded).toBe(true)
  })

  it('"*" still refuses private, loopback and plain-http targets', () => {
    const open = cfg({ schemaAllowlist: ['*'] })
    expect(codeOf(() => schemaService(open, 'https://10.0.0.5'))).toBe('PRIVATE_ADDRESS')
    expect(codeOf(() => schemaService(open, 'https://127.0.0.1'))).toBe('PRIVATE_ADDRESS')
    expect(codeOf(() => schemaService(open, 'http://other.example.com'))).toBe('BAD_URL')
  })

  it('rejects values that are not a usable URL string', () => {
    expect(codeOf(() => schemaService(cfg(), 42))).toBe('BAD_SCHEMA_REF')
    expect(codeOf(() => schemaService(cfg(), '  '))).toBe('BAD_SCHEMA_REF')
    expect(codeOf(() => schemaService(cfg(), 'not a url'))).toBe('BAD_URL')
  })

  it('is off when no schema service is configured', () => {
    expect(codeOf(() => schemaService(cfg({ schemaBaseUrl: null }), 'https://other.example.com'))).toBe('SCHEMA_NOT_CONFIGURED')
  })
})

describe('hostAllowed', () => {
  it('a bare "*" matches every host; "*.x" still matches only subdomains', () => {
    expect(hostAllowed('a.b.example', ['*'])).toBe(true)
    expect(hostAllowed('example.org', ['*.example.org'])).toBe(false)
    expect(hostAllowed('a.example.org', ['*.example.org'])).toBe(true)
  })
})
