import { describe, expect, it } from 'vitest'
import { createTokenProvider } from '../src/oauth.js'

const oauth = { tokenUrl: 'https://kc.example/token', clientId: 'verifier', clientSecret: 's3cret', scope: 'vp' }

// A fake token endpoint: hands out t1, t2, ... and records every request.
function fakeEndpoint(expiresIn: number | undefined = 300) {
  const requests: Array<{ url: string; headers: Headers; body: URLSearchParams }> = []
  const fetchFn = (async (url: string, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers), body: new URLSearchParams(String(init.body)) })
    await Promise.resolve()
    return new Response(JSON.stringify({ access_token: `t${requests.length}`, expires_in: expiresIn }), { status: 200 })
  }) as unknown as typeof fetch
  return { fetchFn, requests }
}

const ok = (token: string | null) => Promise.resolve({ status: 200, token })

describe('createTokenProvider', () => {
  it('without OAuth: sends the static token, or nothing', async () => {
    const seen: Array<string | null> = []
    const run = (t: string | null) => {
      seen.push(t)
      return ok(t)
    }
    await createTokenProvider({ oauth: null, staticToken: 'static', timeoutMs: 1000 }).call(run)
    await createTokenProvider({ oauth: null, staticToken: null, timeoutMs: 1000 }).call(run)
    expect(seen).toEqual(['static', null])
  })

  it('does not retry a 401 for a static token', async () => {
    let calls = 0
    const res = await createTokenProvider({ oauth: null, staticToken: 'x', timeoutMs: 1000 }).call(() => {
      calls++
      return Promise.resolve({ status: 401 })
    })
    expect(res.status).toBe(401)
    expect(calls).toBe(1)
  })

  it('requests a client-credentials token as form data', async () => {
    const { fetchFn, requests } = fakeEndpoint()
    const p = createTokenProvider({ oauth, staticToken: 'ignored', timeoutMs: 1000, fetch: fetchFn })
    const res = await p.call(ok)
    expect(res.token).toBe('t1')
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe(oauth.tokenUrl)
    expect(requests[0].headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(Object.fromEntries(requests[0].body)).toEqual({ grant_type: 'client_credentials', client_id: 'verifier', client_secret: 's3cret', scope: 'vp' })
  })

  it('caches the token until expires_in minus 30 seconds', async () => {
    const { fetchFn, requests } = fakeEndpoint(100)
    let now = 0
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn, now: () => now })
    expect((await p.call(ok)).token).toBe('t1')
    now = 69_000
    expect((await p.call(ok)).token).toBe('t1')
    expect(requests).toHaveLength(1)
    now = 70_000
    expect((await p.call(ok)).token).toBe('t2')
    expect(requests).toHaveLength(2)
  })

  it('shares one token request between concurrent calls', async () => {
    const { fetchFn, requests } = fakeEndpoint()
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn })
    const results = await Promise.all([p.call(ok), p.call(ok), p.call(ok)])
    expect(results.map((r) => r.token)).toEqual(['t1', 't1', 't1'])
    expect(requests).toHaveLength(1)
  })

  it('refreshes once on 401 and retries with the new token', async () => {
    const { fetchFn, requests } = fakeEndpoint()
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn })
    const used: Array<string | null> = []
    const res = await p.call((t) => {
      used.push(t)
      return Promise.resolve({ status: t === 't1' ? 401 : 200, token: t })
    })
    expect(used).toEqual(['t1', 't2'])
    expect(res.status).toBe(200)
    expect(requests).toHaveLength(2)
  })

  it('retries only once when the new token is also rejected', async () => {
    const { fetchFn, requests } = fakeEndpoint()
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn })
    let calls = 0
    const res = await p.call(() => {
      calls++
      return Promise.resolve({ status: 401 })
    })
    expect(res.status).toBe(401)
    expect(calls).toBe(2)
    expect(requests).toHaveLength(2)
  })

  it('concurrent 401s on the same stale token cause a single refresh', async () => {
    const { fetchFn, requests } = fakeEndpoint()
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn })
    await p.call(ok) // t1 cached
    const run = (t: string | null) => Promise.resolve({ status: t === 't1' ? 401 : 200, token: t })
    const results = await Promise.all([p.call(run), p.call(run)])
    expect(results.map((r) => r.token)).toEqual(['t2', 't2'])
    expect(requests).toHaveLength(2)
  })

  it('fails with a generic error that carries no secret when the token endpoint refuses', async () => {
    const fetchFn = (() => Promise.resolve(new Response('{"error":"invalid_client","detail":"s3cret"}', { status: 401 }))) as unknown as typeof fetch
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn })
    const err = await p.call(ok).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(String((err as Error).message)).not.toContain('s3cret')
  })

  it('does not cache a failure: the next call asks again', async () => {
    let n = 0
    const fetchFn = (() => {
      n++
      return Promise.resolve(n === 1 ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ access_token: 'good', expires_in: 300 }), { status: 200 }))
    }) as unknown as typeof fetch
    const p = createTokenProvider({ oauth, staticToken: null, timeoutMs: 1000, fetch: fetchFn })
    await expect(p.call(ok)).rejects.toThrow()
    expect((await p.call(ok)).token).toBe('good')
  })
})
