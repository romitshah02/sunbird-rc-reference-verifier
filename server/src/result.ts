import type { DecodedCredential } from './credential.js'
import { CHECK_FOR_CODE, DEFAULT_CODE_FOR_CHECK, cleanDetail, fromCoreCode } from './reasons.js'
import { combineTrust, evaluateTrust, type TrustedIssuers } from './trust.js'
import { aggregateStates, checkValidity, combineStates, toIso } from './validity.js'
import type {
  CheckName,
  CheckState,
  Checks,
  CredentialSummary,
  Overall,
  PresentationResponse,
  Reason,
  ReasonCode,
  Trust,
  VerifyResult,
} from './types.js'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export interface MapOptions {
  nowMs: number
  skewSeconds: number
  trusted: TrustedIssuers | null
}

// Required checks decide `overall`. holderBinding is required "where applicable": a presentation
// carries a request nonce to bind to, so oid4vc-service evaluates it and it is required there.
// A pasted or scanned credential has no request, so on the direct path holderBinding is always
// NOT_CHECKED and is NOT required (it must not make the result INCOMPLETE by itself).
const REQUIRED_DIRECT: CheckName[] = ['signature', 'issuerKey', 'validity', 'status']
const REQUIRED_PRESENTATION: CheckName[] = [...REQUIRED_DIRECT, 'holderBinding']

export const notChecked = (): Checks => ({
  signature: 'NOT_CHECKED',
  issuerKey: 'NOT_CHECKED',
  validity: 'NOT_CHECKED',
  status: 'NOT_CHECKED',
  holderBinding: 'NOT_CHECKED',
})

interface Evidence {
  checks: Checks
  // Specific codes for failed checks (e.g. NOT_YET_VALID rather than the default EXPIRED).
  reasons: Reason[]
  // Checks that must be OK for the verdict to be VALID.
  required: CheckName[]
  trust: Trust
  claims?: Obj
  credentials?: CredentialSummary[]
}

// The one place that turns evidence into the common result, so every path (direct verify,
// presentation, errors) applies the same fail-closed rules:
//  - cryptographicallyValid needs signature AND issuer key OK, and says nothing about trust;
//  - a required check that is NOT_CHECKED can never produce VALID;
//  - UPSTREAM_ERROR / UNSUPPORTED_FORMAT (nothing could be verified) is never VALID;
//  - CLAIMS_NOT_SATISFIED (the presentation does not answer the request) is INVALID;
//  - an issuer that is not on a configured trusted list is reported untrusted: UNTRUSTED when every
//    required check passed, INVALID when something else is also wrong.
export function assemble(ev: Evidence): VerifyResult {
  const reasons: Reason[] = [...ev.reasons]
  const has = (code: ReasonCode) => reasons.some((r) => r.code === code)

  // Nothing was verified at all (unsupported format / upstream down): that reason says it all.
  const blanket = has('UNSUPPORTED_FORMAT') || has('UPSTREAM_ERROR')
  for (const name of Object.keys(ev.checks) as CheckName[]) {
    const state = ev.checks[name]
    if (state === 'FAILED') {
      // Ensure every failed check has a reason, defaulting to the check's generic code.
      const covered = reasons.some((r) => CHECK_FOR_CODE[r.code] === name)
      if (!covered) reasons.push({ code: DEFAULT_CODE_FOR_CHECK[name] })
    } else if (state === 'NOT_CHECKED' && ev.required.includes(name) && !blanket) {
      if (name === 'status') reasons.push({ code: 'STATUS_NOT_CHECKED' })
      else reasons.push({ code: 'CHECK_NOT_CHECKED', detail: name })
    }
  }
  if (ev.trust.trusted === false && !has('ISSUER_UNTRUSTED')) reasons.push({ code: 'ISSUER_UNTRUSTED' })

  const failed = (Object.values(ev.checks) as CheckState[]).includes('FAILED')
  const incomplete = blanket || ev.required.some((n) => ev.checks[n] !== 'OK' && ev.checks[n] !== 'NOT_APPLICABLE')
  const untrusted = ev.trust.trusted === false
  const invalid = failed || has('CLAIMS_NOT_SATISFIED')
  // An untrusted issuer on an otherwise complete, passing result is UNTRUSTED (authentic, not
  // accepted); with anything else wrong it stays INVALID.
  const overall: Overall = invalid
    ? 'INVALID'
    : untrusted
      ? incomplete
        ? 'INVALID'
        : 'UNTRUSTED'
      : incomplete
        ? 'INCOMPLETE'
        : 'VALID'
  const cryptographicallyValid = ev.checks.signature === 'OK' && ev.checks.issuerKey === 'OK'

  const result: VerifyResult = {
    state: 'done',
    overall,
    cryptographicallyValid,
    checks: ev.checks,
    trust: ev.trust,
    reasons: reasons.filter((r, i) => reasons.findIndex((x) => x.code === r.code && x.detail === r.detail) === i),
  }
  // Claims from a credential whose signature is not confirmed are not shown.
  if (cryptographicallyValid && ev.claims) result.claims = ev.claims
  if (ev.credentials) result.credentials = ev.credentials
  return result
}

// Results that carry no verification at all (never VALID).
export function failureResult(code: 'UNSUPPORTED_FORMAT' | 'UPSTREAM_ERROR', detail?: string): VerifyResult {
  return assemble({
    checks: notChecked(),
    reasons: [detail ? { code, detail } : { code }],
    required: REQUIRED_DIRECT,
    trust: { trusted: null, issuer: null },
  })
}

// Collects reasons and failed checks. A reason code is added once; a failure with a known check
// marks that check FAILED.
function collector() {
  const checks = notChecked()
  const reasons: Reason[] = []
  const add = (code: ReasonCode, detail?: string) => {
    if (!reasons.some((r) => r.code === code)) reasons.push(detail ? { code, detail } : { code })
  }
  const fail = (code: ReasonCode, detail?: string) => {
    const name = CHECK_FOR_CODE[code]
    if (name) checks[name] = 'FAILED'
    add(code, detail)
  }
  return { checks, reasons, add, fail }
}

// credentials-service errors: [{message, code?}] (or plain strings). Only `code` is interpreted;
// the message is shown as a detail.
function errorList(v: unknown): Array<{ code: ReasonCode | null; message?: string }> {
  if (!Array.isArray(v)) return []
  return v.map((e) =>
    isObj(e)
      ? { code: fromCoreCode(e.code), message: typeof e.message === 'string' ? e.message : undefined }
      : { code: null, message: typeof e === 'string' ? e : undefined },
  )
}

// credentials-service answers {status, checks:[{expired, notYetValid?, proof, revoked?, replay?}], errors?}.
export function isCoreVerifyShape(core: unknown): core is Obj {
  return isObj(core) && (Array.isArray(core.checks) || core.status === 'OK' || core.status === 'NOK')
}

// Direct verification of a pasted / scanned credential. No challenge or domain is sent, so core
// cannot evaluate holder binding: it is reported NOT_CHECKED, always, and is not a required check.
export function mapDirectVerify(core: unknown, decoded: DecodedCredential, opts: MapOptions): VerifyResult {
  const c: Obj = isObj(core) ? core : {}
  const first: Obj = Array.isArray(c.checks) && isObj(c.checks[0]) ? c.checks[0] : {}
  const errors = errorList(c.errors)
  // Holder-binding codes do not apply to direct verification and are ignored.
  const codes = errors.flatMap((e) => (e.code && e.code !== 'HOLDER_BINDING_FAILED' && e.code !== 'NONCE_MISMATCH' ? [e.code] : []))
  const detailOf = (code: ReasonCode) => cleanDetail(errors.find((e) => e.code === code)?.message)
  const { checks, reasons, add, fail } = collector()
  const failWithDetail = (code: ReasonCode) => fail(code, detailOf(code))

  // Signature and issuer key: core reports a single `proof`. Verifying a signature needs the
  // issuer's key, so OK means both. On NOK the error code says which one.
  if (first.proof === 'OK') {
    checks.signature = 'OK'
    checks.issuerKey = 'OK'
  } else if (first.proof === 'NOK') {
    failWithDetail(
      codes.includes('ISSUER_KEY_UNRESOLVED') ? 'ISSUER_KEY_UNRESOLVED' : codes.includes('MALFORMED_CREDENTIAL') ? 'MALFORMED_CREDENTIAL' : 'SIGNATURE_INVALID',
    )
  }

  // Status: only what core reports. A credential with no status entry has nothing to revoke, so it
  // is NOT_APPLICABLE; one that has an entry core did not report on stays NOT_CHECKED.
  if (first.revoked === 'OK') checks.status = 'OK'
  else if (first.revoked === 'NOK') failWithDetail('REVOKED')
  else if (!decoded.hasStatus) checks.status = 'NOT_APPLICABLE'

  // Validity: the BFF reads the dates itself (core reports expiry and, now, not-before from the
  // outer JWT as well); a failure from either side fails the check.
  const local = checkValidity(decoded.notBefore, decoded.notAfter, opts.nowMs, opts.skewSeconds)
  if (local.state === 'FAILED') failWithDetail(local.code ?? 'EXPIRED')
  else if (first.notYetValid === 'NOK') failWithDetail('NOT_YET_VALID')
  else if (first.expired === 'NOK') failWithDetail('EXPIRED')
  else checks.validity = local.state

  // Any other coded error is applied too (fail closed), whatever the check flags said.
  for (const code of codes) failWithDetail(code)

  // Core said NOK but nothing above explains it: unknown or absent code, never VALID.
  if (c.status === 'NOK' && reasons.length === 0) add('UPSTREAM_ERROR', cleanDetail(errors[0]?.message))

  const verdict = evaluateTrust(decoded.issuer, decoded.format, opts.trusted)
  const trust: Trust = { trusted: verdict.trusted, issuer: verdict.issuer }
  if (verdict.name) trust.name = verdict.name

  return assemble({
    checks,
    reasons,
    required: REQUIRED_DIRECT,
    trust,
    claims: decoded.claims,
    credentials: [
      {
        format: decoded.format,
        issuer: verdict.issuer,
        type: decoded.type,
        validFrom: firstIso(decoded.notBefore),
        validUntil: firstIso(decoded.notAfter),
        trusted: verdict.trusted,
      },
    ],
  })
}

const firstIso = (values: unknown[]): string | null => {
  for (const v of values) {
    const iso = toIso(v)
    if (iso) return iso
  }
  return null
}

const typeText = (t: unknown): string | null => {
  const list = (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === 'string')
  return list.filter((x) => x !== 'VerifiableCredential').pop() ?? list[0] ?? null
}

const stateOf = (v: unknown): CheckState => (v === 'OK' ? 'OK' : v === 'FAILED' || v === 'NOK' ? 'FAILED' : 'NOT_CHECKED')

// oid4vc-service /vp/status/:id -> pending | declined | expired | the common result.
// The upstream deletes the transaction after the first final read, so this is called once per
// transaction and its output is never stored. Failures are classified by the stable `errorCode`
// (top level and per credential); the free-text `error` is only shown as a detail.
export function mapPresentationStatus(up: unknown, opts: MapOptions): PresentationResponse {
  const u: Obj = isObj(up) ? up : {}
  const final = u.verified === true || u.verified === false || u.status === 'verified' || u.status === 'failed'
  if (!final) return { state: 'pending' }

  const verified = u.verified === true || (u.verified === undefined && u.status === 'verified')
  const topCode = typeof u.errorCode === 'string' ? u.errorCode : null
  if (!verified && topCode === 'PRESENTATION_DECLINED') {
    // The wallet's own words (core's `errorDetail`): untrusted, shown to the user as plain text only.
    const detail = cleanDetail(u.errorDetail)
    return { state: 'declined', reasons: [{ code: 'PRESENTATION_DECLINED', ...(detail ? { detail } : {}) }] }
  }
  if (!verified && topCode === 'REQUEST_EXPIRED') return { state: 'expired', reasons: [{ code: 'REQUEST_EXPIRED' }] }

  const { checks, reasons, add, fail } = collector()
  const upstreamDetail = cleanDetail(u.error)
  const upChecks: Obj = isObj(u.checks) ? u.checks : {}
  const list = Array.isArray(u.credentials) ? u.credentials.filter(isObj) : []

  const summaries: CredentialSummary[] = []
  const verdicts = list.map((cred) => evaluateTrust(cred.issuer, typeof cred.format === 'string' ? cred.format : null, opts.trusted))

  if (list.length > 0) {
    const sig: CheckState[] = []
    const validity: CheckState[] = []
    const status: CheckState[] = []
    list.forEach((cred, i) => {
      const cc: Obj = isObj(cred.checks) ? cred.checks : {}
      sig.push(stateOf(cc.signature))
      status.push(stateOf(cc.status))
      const local = checkValidity([cred.validFrom], [cred.validUntil], opts.nowMs, opts.skewSeconds)
      if (local.state === 'FAILED') add(local.code ?? 'EXPIRED')
      else if (stateOf(cc.validity) === 'FAILED') add(fromCoreCode(cred.errorCode) === 'NOT_YET_VALID' ? 'NOT_YET_VALID' : 'EXPIRED')
      validity.push(combineStates(stateOf(cc.validity), local.state))
      summaries.push({
        format: typeof cred.format === 'string' ? cred.format : 'unknown',
        issuer: verdicts[i].issuer,
        type: typeText(cred.type),
        validFrom: toIso(cred.validFrom),
        validUntil: toIso(cred.validUntil),
        trusted: verdicts[i].trusted,
      })
    })
    checks.signature = aggregateStates(sig)
    checks.validity = aggregateStates(validity)
    checks.status = aggregateStates(status)
    // A verified signature implies the issuer key was resolved.
    checks.issuerKey = checks.signature === 'OK' ? 'OK' : 'NOT_CHECKED'
    if (checks.status === 'FAILED') add('REVOKED')
    if (checks.signature === 'FAILED') {
      const bad = list.find((cred) => stateOf(isObj(cred.checks) ? cred.checks.signature : undefined) === 'FAILED')
      const code = fromCoreCode(bad?.errorCode)
      const detail = cleanDetail(bad?.error)
      if (code === 'ISSUER_KEY_UNRESOLVED') {
        // The key could not be fetched: the signature was never checked.
        checks.signature = 'NOT_CHECKED'
        fail('ISSUER_KEY_UNRESOLVED', detail)
      } else fail(code === 'MALFORMED_CREDENTIAL' ? 'MALFORMED_CREDENTIAL' : 'SIGNATURE_INVALID', detail)
    }
  } else if (verified) {
    // Older upstream without per-credential detail: a verified presentation means signatures
    // checked out, but validity and status are unknown, so they stay NOT_CHECKED.
    checks.signature = 'OK'
    checks.issuerKey = 'OK'
  }

  // Holder binding comes from the presentation-level checks (the only path where it applies).
  const hb = upChecks.holderBinding
  if (hb === 'OK') checks.holderBinding = 'OK'
  else if (hb === 'NOK' || hb === 'FAILED') fail(topCode === 'NONCE_MISMATCH' ? 'NONCE_MISMATCH' : 'HOLDER_BINDING_FAILED', upstreamDetail)

  if (!verified) {
    const code = fromCoreCode(topCode)
    const anyFailed = Object.values(checks).includes('FAILED')
    if (code && (!CHECK_FOR_CODE[code] || !anyFailed)) fail(code, upstreamDetail)
    // An unknown or absent errorCode with nothing else explaining the failure: never VALID.
    else if (!code && !anyFailed) add('UPSTREAM_ERROR', upstreamDetail)
  }

  const trust = list.length > 0 ? combineTrust(verdicts) : evaluateTrust(null, null, opts.trusted)

  return assemble({
    checks,
    reasons,
    required: REQUIRED_PRESENTATION,
    trust,
    claims: isObj(u.claims) ? u.claims : undefined,
    credentials: summaries.length ? summaries : undefined,
  })
}
