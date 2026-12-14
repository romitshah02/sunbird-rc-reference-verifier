// What a QR code holds, decided on the client. Pure so it is easy to reason about.
//  - walletLink: an openid4vp:// (or similar) deep link. For a wallet, not verifiable here.
//  - url: an https link; the BFF fetches it (SSRF-guarded) and returns the credential text.
//  - credential: anything else is sent to /api/verify as-is (PixelPass data is unpacked there), which
//    answers UNSUPPORTED_FORMAT for what it cannot decode (e.g. mdoc).
export type QrPayload =
  | { kind: 'walletLink' }
  | { kind: 'url'; url: string }
  | { kind: 'credential'; text: string }

const WALLET_SCHEME = /^(openid4vp|openid-vc|haip-vp|openid-credential-offer):/i

export function classifyQr(raw: string): QrPayload {
  const text = raw.trim()
  if (WALLET_SCHEME.test(text)) return { kind: 'walletLink' }
  if (/^https?:\/\//i.test(text)) return { kind: 'url', url: text }
  return { kind: 'credential', text }
}
