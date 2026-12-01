// What a QR code holds, decided on the client. Pure so it is easy to reason about.
//  - walletLink: an openid4vp:// (or similar) deep link. For a wallet, not verifiable here.
//  - url: an https link; the BFF fetches it (SSRF-guarded) and returns the credential text.
//  - credential: anything else is sent to /api/verify as-is, which answers UNSUPPORTED_FORMAT for
//    what it cannot decode (e.g. PixelPass-compressed data, mdoc).
export type QrPayload =
  | { kind: 'walletLink' }
  | { kind: 'url'; url: string }
  | { kind: 'credential'; text: string; pixelpass: boolean }

const WALLET_SCHEME = /^(openid4vp|openid-vc|haip-vp|openid-credential-offer):/i

// PixelPass output is base45: uppercase letters, digits and " $%*+-./:" only. A JWT, SD-JWT or
// JSON never fits that alphabet for long, so this is a good enough hint for a friendlier message.
const BASE45 = /^[0-9A-Z $%*+\-./:]{40,}$/

export function classifyQr(raw: string): QrPayload {
  const text = raw.trim()
  if (WALLET_SCHEME.test(text)) return { kind: 'walletLink' }
  if (/^https?:\/\//i.test(text)) return { kind: 'url', url: text }
  return { kind: 'credential', text, pixelpass: BASE45.test(text) }
}
