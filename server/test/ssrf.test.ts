import { describe, expect, it } from 'vitest'
import { SsrfError, checkUrl, hostAllowed, isPrivateAddress } from '../src/ssrf.js'

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
  ])('blocks %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s',
    (ip) => {
      expect(isPrivateAddress(ip)).toBe(false)
    },
  )

  it('treats unparseable input as private', () => {
    expect(isPrivateAddress('not-an-ip')).toBe(true)
  })
})

describe('hostAllowed', () => {
  it('matches exact hosts and wildcard subdomains, case-insensitively', () => {
    expect(hostAllowed('Issuer.Example.org', ['issuer.example.org'])).toBe(true)
    expect(hostAllowed('a.example.org', ['*.example.org'])).toBe(true)
    expect(hostAllowed('example.org', ['*.example.org'])).toBe(false)
    expect(hostAllowed('evilexample.org', ['*.example.org'])).toBe(false)
    expect(hostAllowed('example.org.evil.com', ['example.org'])).toBe(false)
  })
  it('allows nothing when the allowlist is empty', () => {
    expect(hostAllowed('example.org', [])).toBe(false)
  })
})

describe('checkUrl', () => {
  const policy = { allowlist: ['issuer.example.org', '127.0.0.1', 'localhost'], allowPrivate: false }
  const code = (fn: () => unknown) => {
    try {
      fn()
    } catch (e) {
      return e instanceof SsrfError ? e.code : 'other'
    }
    return null
  }

  it('accepts an allowlisted https URL', () => {
    expect(checkUrl('https://issuer.example.org/credentials/1', policy).hostname).toBe('issuer.example.org')
  })
  it('rejects plain http, userinfo and garbage', () => {
    expect(code(() => checkUrl('http://issuer.example.org/x', policy))).toBe('BAD_URL')
    expect(code(() => checkUrl('https://user:pw@issuer.example.org/x', policy))).toBe('BAD_URL')
    expect(code(() => checkUrl('nope', policy))).toBe('BAD_URL')
    expect(code(() => checkUrl('file:///etc/passwd', policy))).toBe('BAD_URL')
  })
  it('rejects hosts that are not on the allowlist', () => {
    expect(code(() => checkUrl('https://evil.example.com/x', policy))).toBe('URL_NOT_ALLOWED')
    expect(code(() => checkUrl('https://169.254.169.254/latest/meta-data', policy))).toBe('URL_NOT_ALLOWED')
  })
  it('rejects a private IP literal even when allowlisted', () => {
    expect(code(() => checkUrl('https://127.0.0.1/x', policy))).toBe('PRIVATE_ADDRESS')
    expect(code(() => checkUrl('https://[::ffff:7f00:1]/x', { ...policy, allowlist: ['::ffff:7f00:1'] }))).toBe('PRIVATE_ADDRESS')
  })
  it('normalizes obfuscated IPv4 before checking', () => {
    expect(code(() => checkUrl('https://2130706433/x', { ...policy, allowlist: ['127.0.0.1'] }))).toBe('PRIVATE_ADDRESS')
  })
  it('allows private targets and http only when ALLOW_PRIVATE_NETS is on', () => {
    const dev = { ...policy, allowPrivate: true }
    expect(checkUrl('http://localhost:8080/x', dev).hostname).toBe('localhost')
    expect(checkUrl('https://127.0.0.1/x', dev).hostname).toBe('127.0.0.1')
  })
})
