import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

// SSRF guard for URLs the BFF fetches on behalf of a user (URLs found in QR codes).
// Layers: scheme, host allowlist, private/loopback/link-local ranges blocked (checked on the
// address the socket actually connects to, so DNS rebinding does not help), redirects
// re-checked per hop, overall timeout, response size cap.

export type SsrfCode = 'BAD_URL' | 'URL_NOT_ALLOWED' | 'PRIVATE_ADDRESS' | 'TOO_LARGE' | 'TIMEOUT' | 'FETCH_FAILED'

export class SsrfError extends Error {
  code: SsrfCode
  constructor(code: SsrfCode) {
    super(code)
    this.code = code
  }
}

export interface UrlPolicy {
  // Exact hostnames, or "*.example.org" for any subdomain. Empty = nothing is allowed.
  allowlist: string[]
  allowPrivate: boolean
}

function v4Bytes(ip: string): number[] | null {
  const p = ip.split('.')
  if (p.length !== 4) return null
  const n = p.map((x) => (/^\d{1,3}$/.test(x) ? Number(x) : Number.NaN))
  return n.every((x) => x >= 0 && x <= 255) ? n : null
}

function isPrivateV4(b: number[]): boolean {
  const [a, c, d] = b
  return (
    a === 0 || // "this" network
    a === 10 ||
    a === 127 || // loopback
    (a === 100 && c >= 64 && c <= 127) || // carrier-grade NAT
    (a === 169 && c === 254) || // link-local, incl. cloud metadata 169.254.169.254
    (a === 172 && c >= 16 && c <= 31) ||
    (a === 192 && c === 0 && (d === 0 || d === 2)) || // 192.0.0.0/24, 192.0.2.0/24
    (a === 192 && c === 168) ||
    (a === 198 && (c === 18 || c === 19)) || // benchmarking
    (a === 198 && c === 51 && d === 100) || // documentation
    (a === 203 && c === 0 && d === 113) || // documentation
    a >= 224 // multicast and reserved
  )
}

function parseV6(ip: string): number[] | null {
  let s = ip.split('%')[0]
  const tail = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  if (tail) {
    const b = v4Bytes(tail[2])
    if (!b) return null
    s = `${tail[1]}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  let groups: string[]
  if (halves.length === 2) {
    const fill = 8 - head.length - rest.length
    if (fill < 1) return null
    groups = [...head, ...new Array<string>(fill).fill('0'), ...rest]
  } else groups = head
  if (groups.length !== 8) return null
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? Number.parseInt(g, 16) : Number.NaN))
  return nums.some(Number.isNaN) ? null : nums
}

function isPrivateV6(g: number[]): boolean {
  const v4 = (hi: number, lo: number) => isPrivateV4([hi >> 8, hi & 255, lo >> 8, lo & 255])
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4(g[6], g[7]) // ::ffff:a.b.c.d
  if (g.slice(0, 6).every((x) => x === 0)) return true // ::, ::1, deprecated IPv4-compatible
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4(g[6], g[7]) // NAT64
  if (g[0] === 0x2002) return v4(g[1], g[2]) // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true // Teredo, documentation
  return (
    (g[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (g[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g[0] & 0xff00) === 0xff00 // multicast
  )
}

// Anything that is not a parseable public address counts as private (fail closed).
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const b = v4Bytes(ip)
    return !b || isPrivateV4(b)
  }
  if (net.isIPv6(ip)) {
    const g = parseV6(ip)
    return !g || isPrivateV6(g)
  }
  return true
}

export function hostAllowed(host: string, allowlist: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return allowlist.some((entry) => {
    const a = entry.trim().toLowerCase()
    // A bare "*" is the admin's explicit opt-in to any host; private addresses are still refused below.
    return a === '*' || (a.startsWith('*.') ? h.endsWith(a.slice(1)) : h === a)
  })
}

// Synchronous part of the guard. Hostnames are resolved and checked again at connect time.
export function checkUrl(raw: string, policy: UrlPolicy): URL {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new SsrfError('BAD_URL')
  }
  const httpOk = policy.allowPrivate && u.protocol === 'http:'
  if (u.protocol !== 'https:' && !httpOk) throw new SsrfError('BAD_URL')
  if (u.username || u.password) throw new SsrfError('BAD_URL')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (!hostAllowed(host, policy.allowlist)) throw new SsrfError('URL_NOT_ALLOWED')
  if (net.isIP(host) && !policy.allowPrivate && isPrivateAddress(host)) throw new SsrfError('PRIVATE_ADDRESS')
  return u
}

function guardedLookup(allowPrivate: boolean): net.LookupFunction {
  return (hostname, options, cb) => {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) return cb(err, '', 4)
      const list = Array.isArray(address) ? address.map((a) => a.address) : [address]
      if (!allowPrivate && list.some(isPrivateAddress)) return cb(new SsrfError('PRIVATE_ADDRESS') as unknown as NodeJS.ErrnoException, '', 4)
      cb(null, address, family)
    })
  }
}

interface FetchOptions {
  timeoutMs: number
  maxBytes: number
  maxRedirects?: number
}

function requestOnce(
  url: URL,
  policy: UrlPolicy,
  opts: FetchOptions,
): Promise<{ status: number; location?: string; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    // http.request and https.request share this call shape; the cast avoids a union-of-overloads error.
    const lib: typeof http = url.protocol === 'https:' ? (https as unknown as typeof http) : http
    const req = lib.request(
      url,
      { method: 'GET', headers: { accept: 'application/json, text/plain, */*' }, lookup: guardedLookup(policy.allowPrivate), agent: false },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          res.resume()
          const location = typeof res.headers.location === 'string' ? res.headers.location : undefined
          return settle(() => resolve({ status, location, body: '' }))
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > opts.maxBytes) {
            settle(() => reject(new SsrfError('TOO_LARGE')))
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => settle(() => resolve({ status, body: Buffer.concat(chunks).toString('utf8') })))
        res.on('error', () => settle(() => reject(new SsrfError('FETCH_FAILED'))))
      },
    )
    // Overall deadline, not just idle time, so a slow-drip response cannot hold the request open.
    const timer = setTimeout(() => {
      settle(() => reject(new SsrfError('TIMEOUT')))
      req.destroy()
    }, opts.timeoutMs)
    req.on('error', (e) => settle(() => reject(e instanceof SsrfError ? e : new SsrfError('FETCH_FAILED'))))
    req.end()
  })
}

// GET a user-supplied URL as text, subject to the policy above.
export async function fetchText(raw: string, policy: UrlPolicy, opts: FetchOptions): Promise<string> {
  let url = checkUrl(raw, policy)
  const hops = opts.maxRedirects ?? 3
  for (let i = 0; i <= hops; i++) {
    const res = await requestOnce(url, policy, opts)
    if (res.status >= 300 && res.status < 400 && res.location) {
      url = checkUrl(new URL(res.location, url).toString(), policy)
      continue
    }
    if (res.status < 200 || res.status >= 300) throw new SsrfError('FETCH_FAILED')
    return res.body
  }
  throw new SsrfError('FETCH_FAILED')
}
