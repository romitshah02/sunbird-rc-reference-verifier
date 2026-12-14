import { UpstreamError } from './upstream.js'

// Bearer tokens for oid4vc-service, whose /vp/request and /vp/status are guarded by Keycloak
// when core runs with ENABLE_AUTH=true.
//  - OAuth2 client credentials (OID4VC_TOKEN_URL, OID4VC_CLIENT_ID, OID4VC_CLIENT_SECRET,
//    optional OID4VC_SCOPE): token cached in memory until expires_in minus 30 s, concurrent
//    refreshes share one request, and a 401 from the service triggers one refresh and retry;
//  - else the static OID4VC_TOKEN, sent as is;
//  - else no Authorization header (core with ENABLE_AUTH=false).
// Neither the secret nor any token is ever logged or returned to the browser.

export interface OAuthConfig {
  tokenUrl: string
  clientId: string
  clientSecret: string
  scope?: string
}

export interface TokenProviderOptions {
  oauth: OAuthConfig | null
  staticToken: string | null
  timeoutMs: number
  // Injected in tests.
  fetch?: typeof fetch
  now?: () => number
}

export interface TokenProvider {
  // Runs `run` with the current token (null = unauthenticated). With OAuth configured, a 401
  // answer is retried exactly once with a freshly fetched token.
  call<T extends { status: number }>(run: (token: string | null) => Promise<T>): Promise<T>
}

const EXPIRY_MARGIN_MS = 30_000
// Used when the token endpoint omits expires_in.
const DEFAULT_TTL_S = 60

export function createTokenProvider(opts: TokenProviderOptions): TokenProvider {
  if (!opts.oauth) {
    return { call: (run) => run(opts.staticToken) }
  }
  const oauth: OAuthConfig = opts.oauth

  const doFetch = opts.fetch ?? fetch
  const now = opts.now ?? Date.now
  let cached: { token: string; expiresAt: number } | null = null
  let inflight: Promise<string> | null = null

  async function requestToken(): Promise<string> {
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret,
    })
    if (oauth.scope) form.set('scope', oauth.scope)

    let json: unknown
    try {
      const res = await doFetch(oauth.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form.toString(),
        signal: AbortSignal.timeout(opts.timeoutMs),
      })
      if (!res.ok) throw new Error('token endpoint refused')
      json = await res.json()
    } catch {
      // The cause is not exposed: it could echo request details.
      throw new UpstreamError('token request failed')
    }
    const body = json as { access_token?: unknown; expires_in?: unknown } | null
    if (typeof body?.access_token !== 'string' || !body.access_token) throw new UpstreamError('token request failed')
    const seconds = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) ? body.expires_in : DEFAULT_TTL_S
    cached = { token: body.access_token, expiresAt: now() + seconds * 1000 - EXPIRY_MARGIN_MS }
    return body.access_token
  }

  // `stale` is a token the service just rejected: it is dropped, but only if it is still the
  // cached one (another request may already have replaced it).
  async function getToken(stale?: string): Promise<string> {
    if (stale !== undefined && cached?.token === stale) cached = null
    if (cached && now() < cached.expiresAt) return cached.token
    inflight ??= requestToken().finally(() => {
      inflight = null
    })
    return inflight
  }

  return {
    async call(run) {
      const token = await getToken()
      const res = await run(token)
      if (res.status !== 401) return res
      return run(await getToken(token))
    },
  }
}
