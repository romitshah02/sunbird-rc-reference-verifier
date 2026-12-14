# Sunbird RC reference web verifier

A configurable reference web verifier for Sunbird RC. A single-page app plus a small stateless backend-for-frontend (BFF) that checks:

- the **signature** and the **issuer key**,
- the **validity period** (not-before and expiry, with clock skew),
- the **revocation status**,
- the **holder binding** (presentation nonce and key binding), for presentations only,
- and, separately, whether the **issuer is trusted**.

Cryptographic validity and issuer trust are never mixed: a credential signed by an issuer that is not on your trusted list is reported as cryptographically valid **and** untrusted.

Nothing is kept. There is no database, no volume, no cache, and the app stores no credential or result in the browser (only your language choice).

## Modes

| Tab | What it does |
|---|---|
| Scan a QR code | The QR is decoded in the browser with the native `BarcodeDetector` (camera or uploaded image). A QR can hold a credential, an `https` link, or an `openid4vp://` link. |
| Request | Asks the wallet for a presentation. The BFF creates an OpenID4VP request, the page shows it as a QR code and a copyable link, and polls until the wallet answers, declines or the request expires. The request comes from a **Saved request** (a preset, or a custom DCQL query or Presentation Exchange definition, if enabled) or from a **Credential schema** (pick the fields to ask for, see "Build request" below). The schema choice appears only when `SCHEMA_BASE_URL` is set. |

What a QR is allowed to hold:

- **A credential** (VC, JWT, SD-JWT): verified directly.
- **An `https` link**: fetched by the BFF through the SSRF guard (see Security), then verified. Off unless `QR_URL_ALLOWLIST` is set.
- **An `openid4vp://` link**: explained as a wallet link. It is meant to be opened by a wallet and cannot be verified here.
- **A PixelPass-compressed credential** (base45 + zlib, as Inji shows): unpacked on the server (Node's built-in zlib, output capped at 1 MB) and verified like any other JSON-LD, JWT or SD-JWT credential. PixelPass-packed mdoc (CBOR) still says `UNSUPPORTED_FORMAT`.

## Result

Every mode shows the same panel: an overall verdict, then the **claims** (what was shared), then the **reasons** (only when there is something to explain), then a collapsible **Details** section with the **Cryptographic checks** (signature, issuer key, validity period, revocation status, holder binding, each `OK`, `FAILED` or `NOT_CHECKED`; holder binding reads "not checked on direct verification" for a scanned credential), **Issuer trust** (trusted, untrusted or unknown) and one compact card per credential. Details starts open unless the result is simply valid.

`overall` is one of:

- `VALID`: every required check is `OK` and the issuer is not known to be untrusted.
- `UNTRUSTED`: every required check is `OK`, so the credential is authentic, but the issuer is not on the trusted list you configured. It is not a forgery; whether to accept it is your decision.
- `INVALID`: a check `FAILED`, the presentation does not answer the request, or the issuer is untrusted while a required check also did not pass.
- `INCOMPLETE`: nothing failed, but a required check could not be done. **Never treat `INCOMPLETE` as valid.**

The verifier fails closed: anything unknown or not reported is `NOT_CHECKED`, never `OK`. Required checks are signature, issuer key, validity and status. Holder binding is evaluated **where applicable**: only for presentations, from the oid4vc-service result, where it is also required. On direct verification there is no request nonce to bind to, so it is always `NOT_CHECKED` and is not required (it never makes a result `INCOMPLETE` by itself).

Reason codes (all language-free; the page translates them):

| Code | Meaning |
|---|---|
| `SIGNATURE_INVALID` | The signature does not verify. |
| `MALFORMED_CREDENTIAL` | The credential could not be parsed by the upstream. |
| `ISSUER_KEY_UNRESOLVED` | The issuer key could not be resolved. |
| `EXPIRED`, `NOT_YET_VALID` | Outside the validity period. |
| `REVOKED` | The status check says revoked. (`STATUS_FAILED` is the generic fallback for a failed status check.) |
| `STATUS_NOT_CHECKED` | The upstream did not report a status. |
| `HOLDER_BINDING_FAILED`, `NONCE_MISMATCH` | Presentations only: key binding is missing or wrong, or the nonce is not this request's. |
| `CLAIMS_NOT_SATISFIED` | The presented credentials do not satisfy the request (`INVALID`). |
| `PRESENTATION_DECLINED` | The wallet declined or had nothing to share (state `declined`). |
| `REQUEST_EXPIRED` | The request expired before the wallet answered (state `expired`). |
| `ISSUER_UNTRUSTED` | The issuer is not on the configured trusted list. |
| `UNSUPPORTED_FORMAT` | Format not supported (`INCOMPLETE`). |
| `UPSTREAM_ERROR` | The upstream failed, or reported a failure with an unknown or absent code (`INCOMPLETE`, never `VALID`). |
| `CHECK_NOT_CHECKED` | A required check, named in `detail`, could not be performed. |

Reasons come from stable codes sent by core, never from parsing error text: `errors[].code` plus the check flags from credentials-service, and `errorCode` (top level and per credential) from oid4vc-service. Free text is only shown as a short `detail`.

## Run it

Requires Node 22 and npm. The repo has two packages: the SPA (root) and the BFF (`server/`).

```
npm run install:all          # npm install in the root and in server/
cp .env.example .env         # set CREDENTIALS_BASE_URL, OID4VC_BASE_URL, OID4VC_TOKEN
cp verifier.config.example.json verifier.config.json      # optional: presets
cp trusted-issuers.example.json trusted-issuers.json      # optional: issuer trust
```

If you set `TRUSTED_ISSUERS_FILE` or `VERIFIER_CONFIG_FILE`, point it at the file you created (paths are relative to the repo root).

```
npm run dev          # BFF on :3600 (tsx watch) + Vite on :5173; /api is proxied to the BFF
npm run typecheck    # SPA and BFF
npm run lint
npm test             # BFF unit tests (vitest)
npm run build        # SPA -> dist/, BFF -> server/dist/
npm start            # one Node process on :3600 serving dist/ and /api
```

`npm run dev:server` and `npm run dev:web` start the two halves separately.

### Docker

One image, one Node process, serving the SPA and `/api`:

```
docker build -t reference-verifier .
docker run --rm -p 3600:3600 \
  -e CREDENTIALS_BASE_URL=http://credential:3000 \
  -e OID4VC_BASE_URL=http://oid4vc-service:3400 \
  -e OID4VC_TOKEN=... \
  -v "$PWD/verifier.config.json:/config/verifier.config.json:ro" \
  -e VERIFIER_CONFIG_FILE=/config/verifier.config.json \
  reference-verifier
```

Nothing needs a volume except the optional read-only config files. Configuration is read at startup, so changing a file means restarting the container. All settings are runtime environment variables; nothing is baked into the image.

## Configuration

All configuration is read by the BFF at startup. Nothing here is exposed to the browser except what `GET /api/config` returns (presets, languages, QR modes, and three booleans).

| Variable | Default | Meaning |
|---|---|---|
| `CREDENTIALS_BASE_URL` | none | credentials-service base URL. `POST /credentials/verify` is called here. Required for the QR tab. |
| `OID4VC_BASE_URL` | none | oid4vc-service base URL (`/vp/request`, `/vp/status/:id`). Required for the presentation tab. |
| `OID4VC_TOKEN_URL`, `OID4VC_CLIENT_ID`, `OID4VC_CLIENT_SECRET`, `OID4VC_SCOPE` | none | OAuth2 client credentials for oid4vc-service (see below). The first three go together; the scope is optional. |
| `OID4VC_TOKEN` | none | Static bearer token for oid4vc-service. Used only when `OID4VC_TOKEN_URL` is not set. |
| `VERIFIER_NAME` | `Sunbird RC Reference Verifier` | `client_name` shown by the wallet. Also settable as `clientName` in the config file. |
| `VERIFIER_CONFIG_FILE` | `./verifier.config.json` if present | JSON file with presets and languages (below). If unset and the file is missing, one built-in "any SD-JWT" preset is used. If set and missing, startup fails. |
| `TRUSTED_ISSUERS_FILE` | none | JSON file of trusted issuers (below). If unset, trust is reported as unknown. |
| `CLOCK_SKEW_SECONDS` | `60` | Tolerance applied to not-before and expiry. |
| `REQUEST_TTL_SECONDS` | `300` | Lifetime of a presentation request. Keep it equal to oid4vc-service `VP_TXN_TTL`; it only drives the countdown on the page (returned as `expiresIn` by `POST /api/presentations`). |
| `ALLOW_CUSTOM_REQUESTS` | `false` | Let the page send a custom DCQL query or Presentation Exchange definition to `POST /api/presentations`. |
| `QR_URL_ALLOWLIST` | empty | Comma-separated hosts the BFF may fetch for a QR link. `*.example.org` allows subdomains. Empty disables URL QRs. |
| `SCHEMA_BASE_URL` | none | credential-schema service base URL (e.g. `http://localhost:3333`). Enables the "Credential schema" choice on the Request tab; unset hides it. |
| `SCHEMA_URL_ALLOWLIST` | empty | Comma-separated hosts (same syntax as `QR_URL_ALLOWLIST`) a user-supplied schema URL, or a schema service added in the UI, may point at, besides the `SCHEMA_BASE_URL` host. `*` allows any public host; private, loopback and link-local addresses stay refused unless `ALLOW_PRIVATE_NETS`. |
| `SCHEMA_TOKEN` | none | Static bearer token for the schema service, sent only to `SCHEMA_BASE_URL`. |
| `AGE_SCHEMA_ID` | none | Schema id of the age credential. With `SCHEMA_BASE_URL` set, turns the **Age check** tab on (see "Age check"). Also read from `age.schemaId` in `verifier.config.json`; the variable wins. |
| `ALLOW_PRIVATE_NETS` | `false` | Allow private, loopback and link-local targets and plain `http` for QR links and for schema URLs outside the schema service. Development only. |
| `FETCH_TIMEOUT_MS` | `10000` | Timeout for QR URL and schema URL fetches and for calls to the upstream services. |
| `MAX_FETCH_BYTES` | `262144` | Maximum size of a fetched QR URL, schema URL or schema list response. Raise it if the schema service has many schemas (the list endpoint returns every schema in full). |
| `BODY_LIMIT_BYTES` | `2097152` | Maximum request body size. |
| `LANGUAGES` | from config file, else `en,pt,fr,es,ar` | Languages offered in the dropdown. |
| `PORT` / `HOST` | `3600` / `0.0.0.0` | Listen address. |
| `LOG_LEVEL` | `info` | Pino log level. |
| `STATIC_DIR` | `./dist` if it exists | Built SPA to serve. |

### Authentication to oid4vc-service

When core runs with `ENABLE_AUTH=true`, oid4vc-service's `/vp/request` and `/vp/status/:id` need a Keycloak JWT. The BFF supports, in this order:

1. **OAuth2 client credentials**: set `OID4VC_TOKEN_URL`, `OID4VC_CLIENT_ID`, `OID4VC_CLIENT_SECRET` (and optionally `OID4VC_SCOPE`). The BFF posts `grant_type=client_credentials` (form-encoded) to the token URL, keeps the access token in memory until `expires_in` minus 30 seconds, shares one refresh between concurrent requests, and on a `401` from oid4vc-service refreshes once and retries. Startup fails if the token URL is set without the id and secret.
2. **Static token**: `OID4VC_TOKEN`, sent as is, when no token URL is set.
3. **None**: with neither, the calls are unauthenticated (core's default, `ENABLE_AUTH=false`).

Tokens and the client secret are never logged and never appear in `/api/config`. The credentials-service call is not authenticated.

### `verifier.config.json`

See `verifier.config.example.json`. Presets are what the Request tab offers:

```json
{
  "clientName": "My Verifier",
  "languages": ["en", "fr"],
  "presets": [
    {
      "id": "student-enrolment",
      "label": "Student Enrolment",
      "description": "Shown under the picker.",
      "dcql": { "credentials": [ { "id": "q1", "format": "dc+sd-jwt", "meta": { "vct_values": ["..."] } } ] }
    },
    {
      "id": "any-credential-pex",
      "label": "Any credential (Presentation Exchange)",
      "presentationDefinition": {
        "id": "any-credential",
        "input_descriptors": [
          { "id": "any-credential", "constraints": { "fields": [ { "path": ["$.vc.credentialSubject", "$.credentialSubject"] } ] } }
        ]
      }
    }
  ]
}
```

A preset carries **exactly one** of `dcql` (a DCQL query object, sent upstream as `dcql_query`) or `presentationDefinition` (a Presentation Exchange definition, sent as `presentation_definition`). Both or neither fails at startup, as does an empty `credentials` or `input_descriptors` list. Preset ids must match `[A-Za-z0-9_-]{1,64}`. The example ships a generic "any SD-JWT" preset, a Student Enrolment preset and a generic Presentation Exchange preset (for wallets such as Inji). Every request also carries `client_metadata` with `client_name` and `vp_formats` (the formats and signature types this stack checks: `ldp_vc`/`ldp_vp` with Ed25519, `jwt_vc_json`/`jwt_vp`, `vc+sd-jwt`, `dc+sd-jwt`). Some wallets, such as Inji, refuse a request without `vp_formats`. A preset's optional `clientMetadata` object is merged over these and can replace them.

### `trusted-issuers.json`

See `trusted-issuers.example.json`:

```json
{ "issuers": [ { "id": "did:web:issuer.example.org", "name": "Example University", "formats": ["dc+sd-jwt"] } ] }
```

`name` and `formats` are optional. When `formats` is set, the issuer is trusted only for those credential formats. Issuer ids are compared exactly, ignoring a `#fragment`. With no file, `trust.trusted` is `null` (unknown). With a file, an issuer that is missing or not listed is `false`.

## BFF API

All `/api` responses carry `Cache-Control: no-store`.

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | `{status: "ok"}`. |
| `GET /api/config` | `{presets: [{id, label, description, dcql?, presentationDefinition?}], languages, qrUrlEnabled, allowCustomRequests, trustConfigured, schemaBuilder}`. |
| `POST /api/verify` | Body `{credential: string \| object, kind?: "auto"}`. Calls credentials-service with `{verifiableCredential, options: {}}` (no challenge or domain: a credential carries its own nonce, so sending ours would fail every one) and returns the common result. |
| `POST /api/presentations` | Body `{presetId}`, or `{schemaRequest}` (see Build request), or `{dcql}` or `{presentationDefinition}` (exactly one; custom requests only if `ALLOW_CUSTOM_REQUESTS=true`). Proxies to oid4vc-service `POST /vp/request` (as `dcql_query` or `presentation_definition`) and returns `{transactionId, link}`. |
| `GET /api/presentations/:id` | Proxies `GET /vp/status/:id`. Returns `{state: "pending"}`, `{state: "declined", reasons: [PRESENTATION_DECLINED]}` (the wallet declined or shared nothing), `{state: "expired", reasons: [REQUEST_EXPIRED]}` (core has no such transaction, or reports `REQUEST_EXPIRED`) or the common result. The client stops polling at its first final answer, so a 404 from core means the request expired unanswered. |
| `GET /api/schemas` | `[{id, name, vct, formats}]`, the schemas the schema service has opted into OID4VCI. `?service=<base url>` lists another schema service instead (see "Adding a schema service"). |
| `POST /api/schemas/resolve` | Body `{id}` or `{url}` (exactly one); `{id, service}` looks the id up in a service added in the UI. Returns `{id, name, vct, formats: [{format, requestable, fieldSelection, reason?}], fields: [{name, type, required}]}`. |
| `POST /api/resolve-qr` | Body `{url}`. SSRF-guarded fetch of a QR link; returns `{credential: <text>}`. |

The common result:

```
{
  state: "done",
  overall: "VALID" | "UNTRUSTED" | "INVALID" | "INCOMPLETE",
  cryptographicallyValid: boolean,
  checks: { signature, issuerKey, validity, status, holderBinding },   // OK | FAILED | NOT_CHECKED
                                                                        // holderBinding: presentations only, else NOT_CHECKED
  trust: { trusted: boolean | null, issuer: string | null, name?: string },
  claims?: object,                                                      // only when cryptographically valid
  credentials?: [{ format, issuer, type, validFrom, validUntil, trusted }],
  reasons: [{ code, detail? }]
}
```

How each check is decided:

- **Signature and issuer key**: from credentials-service `proof` (direct) or oid4vc-service per-credential `checks.signature` (presentation). A verified signature implies the key was resolved. On failure the error code says which: `ISSUER_KEY_UNRESOLVED` marks the issuer key failed and leaves the signature `NOT_CHECKED`.
- **Validity**: the BFF decodes the credential (JWT/SD-JWT payload, or JSON-LD `validFrom`/`issuanceDate`/`validUntil`/`expirationDate`) and checks not-before and expiry itself, with `CLOCK_SKEW_SECONDS`. A credential with no dates, or unreadable dates, is `NOT_CHECKED`. An upstream `expired` or `notYetValid` failure (core also checks the outer JWT `exp` and `nbf`) fails the check too.
- **Status**: only what the upstream reports (`revoked` in credentials-service, `checks.status` in oid4vc-service). Revoked is `REVOKED`. If it does not report, it is `NOT_CHECKED` with `STATUS_NOT_CHECKED`.
- **Holder binding**: presentations only, from the oid4vc-service presentation-level check (`NONCE_MISMATCH` when core says the nonce is wrong). Direct verification reports `NOT_CHECKED` and does not require it.
- **Trust**: the trusted-issuers file, independent of all of the above.

## Age check

The **Age check** tab answers one question, "is this person at least N years old?", with **Allowed** or **Not allowed**. It never shows a date of birth, a name or a claims table. It appears only when the schema service (`SCHEMA_BASE_URL`) and an age schema (`AGE_SCHEMA_ID`) are both configured, and it is the first tab.

The age schema is an SD-JWT credential whose fields are booleans named `age_over_NN` (for example `age_over_13`, `age_over_18`, `age_over_21`), none of them required. The verifier picks the minimum age from the `age_over_NN` fields the schema declares; the request asks for that one field only. Two ways to check:

- **Ask the wallet.** The page shows a request QR code (or an "open in wallet" link), as on the Request tab. The holder consents and the wallet answers; the presentation is bound to the holder's key and this request's nonce.
- **Scan the holder's QR code.** The credential is verified directly, as on the Scan tab. A scanned credential is **not** bound to its holder, so a copied QR code would pass. The result page says so.

**Allowed** needs both a fully `VALID` result (so an untrusted issuer, an incomplete check, a revoked or expired credential are all refused) and the requested flag equal to `true`. Anything else is **Not allowed** (fail closed). The rule is `ageVerdict` in `server/src/age.ts`.

## Build request

The "Credential schema" choice on the Request tab builds an OpenID4VP request from a credential schema, so a verifier does not have to hand-write DCQL.

How it works:

1. Pick a schema from the dropdown (`GET /api/schemas`, listed from `{SCHEMA_BASE_URL}/credential-schema/oid4vci-configs`) (`POST /api/schemas/resolve`). To use another schema service, add its URL first (see "Adding a schema service").
2. The page shows the schema name and `vct`, every format the schema declares (`oid4vciConfig.oid4vciFormats`; formats that cannot be requested are shown disabled, with the reason) and, for SD-JWT formats, the schema's fields. Required fields are checked and locked. For the other formats the page says the whole credential is requested and offers no fields.
3. Request sends `POST /api/presentations` with `{schemaRequest: {schemaRef: {id | url}, format, fields, query?}}`. The BFF **re-fetches the schema itself** (it never trusts the browser), checks the choices and builds the DCQL query. For an SD-JWT format that is `{credentials: [{id, format, meta: {vct_values: [vct]}, claims: [{path: [field]}, ...]}]}`, and every required field is always added. For `ldp_vc`, `jwt_vc_json` and `jwt_vc_json-ld` it is `{credentials: [{id, format, meta: {type_values: [["VerifiableCredential", <schema name>]]}}]}` with no `claims` (the whole credential), and `fields` must be empty or omitted. oid4vc-service matches W3C-format credentials by `type_values` against the types it issued (`["VerifiableCredential", <schema name>]`); if a schema has no name, only `format` is sent. The query goes upstream as `dcql_query` with `client_metadata.client_name`, exactly like a preset, then the usual QR, poll and result flow runs.

**Request style.** The page also offers **Presentation Exchange** (for wallets such as Inji that answer a `presentation_definition`); the body then carries `query: "pex"` (default `"dcql"`). The same checks run, and the query goes upstream as `presentation_definition` with one input descriptor: `format` is `{<format>: <proof types or algs>}` taken from the same list as `vp_formats` (Inji needs `ldp_vc.proof_type` there); for an SD-JWT format the fields are `$.vct` (a `type: string` filter whose `pattern` matches exactly the schema's vct; Inji requires `pattern`) plus a `$['field']` path per chosen and required field; for `ldp_vc`, `jwt_vc_json` and `jwt_vc_json-ld` they are every schema property as `$.credentialSubject['x']` / `$.vc.credentialSubject['x']`, with the non-required ones marked `optional: true`. Presentation Exchange has no credential-type match, so a W3C credential is pinned by the properties it holds. oid4vc-service honours `optional`; Inji's matcher ignores it, so in Inji a credential that lacks one of the schema's optional properties will not match.

Because the DCQL is built by the server from a schema it fetched, this path works with `ALLOW_CUSTOM_REQUESTS=false`. No DCQL from the browser is ever used: only a schema reference, a format and field names, each validated against the fetched schema.

The page only offers schemas from the dropdown. The API also accepts a schema URL instead of an id (`{url}`), resolved like this:

- **An id** is looked up in the schema service's `oid4vci-configs` list. (`GET /credential-schema/:id` carries neither the `vct` nor the formats, only that list does, so it is the source of truth.) If several versions are listed, the highest wins.
- **A URL on the schema service itself** (same origin as `SCHEMA_BASE_URL`) must be a `/credential-schema/<id>` URL; it is resolved by id as above. `SCHEMA_TOKEN` is therefore only ever sent to the schema service's list endpoint, never to a path the user typed.
- **Any other URL** must be on `SCHEMA_URL_ALLOWLIST` (or the schema service's host), and goes through the same SSRF guard as QR links (`https` only, private ranges blocked unless `ALLOW_PRIVATE_NETS`, `FETCH_TIMEOUT_MS`, `MAX_FETCH_BYTES`, redirects re-checked). It is fetched without credentials and may return either an `oid4vci-configs` entry or a `credential-schema` record; a record carries no `vct` or formats, so it can be inspected but not requested.

Format rules. The user chooses among the formats the schema declares. Only SD-JWT formats allow picking fields; the others are requested whole:

| Format | Requestable | Field selection | Reason code |
|---|---|---|---|
| `vc+sd-jwt`, `dc+sd-jwt` | yes | yes (required fields locked) | |
| `ldp_vc`, `jwt_vc_json`, `jwt_vc_json-ld` | yes | no (whole credential) | |
| `mso_mdoc` | no | no | `MDOC_UNSUPPORTED` (claim paths need namespaces; not built yet) |
| any other format | no | no | `UNKNOWN_FORMAT` |

### Adding a schema service

Besides the configured `SCHEMA_BASE_URL`, a user can add another schema service in the page ("Add a schema service URL"). The backend lists that service's schemas (`GET /api/schemas?service=<base url>`) before accepting it, so a wrong or blocked URL fails at once. Added services live in the page only (nothing is stored on the server or in the browser), and the dropdown then offers a "Schema service" choice.

An added service goes through the same SSRF guard as QR links and must be on `SCHEMA_URL_ALLOWLIST` (the configured host is always allowed). `SCHEMA_URL_ALLOWLIST=*` allows any public host, which suits trusted deployments only: the schema decides which credential type and fields the verifier asks holders for. Private, loopback and link-local addresses stay refused unless `ALLOW_PRIVATE_NETS`. `SCHEMA_TOKEN` is sent only to the configured service, never to an added one.

A schema with no requestable format cannot be requested (`NO_REQUESTABLE_FORMAT`). A missing `vct` only blocks the SD-JWT formats (`NO_VCT`), since only they need `meta.vct_values`. `/api/schemas/resolve` still answers `200` for these so the page can show the formats and explain; the rejection happens on `POST /api/presentations`. The presentation result for a whole-credential request goes through the same flow and result mapping as any other.

Error codes (`{error: code}`; the page translates them):

| Code | HTTP | Meaning |
|---|---|---|
| `SCHEMA_NOT_CONFIGURED` | 503 | `SCHEMA_BASE_URL` is not set. |
| `BAD_SCHEMA_REF` | 400 | Not exactly one of `id` / `url`, or not a string. |
| `SCHEMA_NOT_FOUND` | 404 | No such schema in the schema service. |
| `SCHEMA_UPSTREAM_ERROR` | 502 | The schema service failed, or the schema could not be read. |
| `NO_VCT` | 422 | An SD-JWT format was chosen but the schema has no `vct`. |
| `NO_REQUESTABLE_FORMAT` | 422 | None of its formats can be requested. |
| `FORMAT_NOT_REQUESTABLE` | 422 | The chosen format is not one of the requestable formats of the schema. |
| `UNKNOWN_FIELD` | 422 | A field is not a property of the schema. |
| `NO_FIELDS` | 422 | No fields were chosen for an SD-JWT format. |
| `FIELDS_NOT_ALLOWED` | 422 | Fields were sent for a format without field selection (the whole credential is requested). |
| `BAD_URL`, `URL_NOT_ALLOWED`, `PRIVATE_ADDRESS`, `TOO_LARGE`, `TIMEOUT`, `FETCH_FAILED` | 400, 403, 403, 413, 504, 502 | The SSRF guard or fetch limits, for a URL or an oversized schema list. |

Limitations: only top-level schema properties are offered, and only for SD-JWT formats (a nested object or array property is one field, requested by its top-level name as `[name]`); the other formats have no selective disclosure and no field picking; mdoc is not offered yet; a whole-credential request cannot be narrowed to a schema version; schemas that are not published or not opted into OID4VCI (`oid4vciEnabled`) do not appear in the list.

## Security and no-retention

- **Stateless.** The BFF keeps no credential, claim or result. The oid4vc-service deletes a transaction after the first final read, so `GET /api/presentations/:id` returns the final result once and the BFF neither caches nor stores it. The browser holds results in React state only; nothing is written to `localStorage`, cookies or IndexedDB (except the chosen language).
- **Logging.** Only method, route, status code and duration are logged. Request and response bodies, credentials, claims, tokens and URLs are never logged.
- **No browser secrets.** The upstream URLs and the oid4vc credentials (token, client secret, fetched access token) and `SCHEMA_TOKEN` live in the BFF only. `/api/config` never returns them, nor the trusted-issuers list.
- **SSRF guard** for QR links: `https` only (plain `http` only with `ALLOW_PRIVATE_NETS`), no URL credentials, host must match `QR_URL_ALLOWLIST`, and loopback, private, link-local, carrier-grade NAT, multicast and reserved ranges (IPv4 and IPv6, including IPv4-mapped forms) are refused. The address is checked at connection time, so DNS rebinding does not help; redirects are re-checked per hop (max 3); there is an overall timeout and a size cap.
- Request bodies are limited (`BODY_LIMIT_BYTES`), transaction ids are validated before being used in an upstream URL, custom requests are off by default, and responses carry `nosniff`, `no-referrer`, a restrictive CSP and `frame-ancestors 'none'`.
- Put the verifier behind TLS. There is no authentication or rate limiting: add both at your gateway if the instance is public.

## Languages

English (default), Português, Français, Español and العربية (right to left; `i18n.tsx` sets `dir="rtl"`). The text lives in `src/i18n/`: `en.ts` is the source of truth and the other dictionaries are typed against it, so a missing or extra key fails `npm run typecheck`. The choice is the only thing kept in the browser. Reason codes and errors are language-free codes translated under `reason.*` and `error.*`. The new verifier strings in pt, fr, es and ar are not yet reviewed by native speakers (marked `TODO-reviewed` in each file).

To add a language: copy `en.ts`, translate, then add it to `DICTS` and `LANGS` in `i18n.tsx` (and `RTL_LANGS` if needed).

## Project layout

```
server/
  src/index.ts        startup: .env, config, listen
  src/app.ts          Fastify routes, hooks (no-store, security headers, minimal logging)
  src/config.ts       env + verifier.config.json -> Config, public config
  src/result.ts       evidence -> common result (direct verify and presentation)
  src/credential.ts   local decode of JWT / SD-JWT / JSON-LD (issuer, dates, claims)
  src/validity.ts     not-before / expiry with clock skew
  src/trust.ts        trusted-issuers evaluation
  src/reasons.ts      core error codes -> reason codes, check mapping
  src/oauth.ts        OAuth2 client-credentials token provider for oid4vc-service
  src/ssrf.ts         URL policy and guarded fetch
  src/schema-request.ts  schema -> DCQL or Presentation Exchange for the "Credential schema" request (pure builder + schema fetching)
  src/upstream.ts     calls to credentials-service and oid4vc-service
  src/types.ts        result contract, shared with the SPA (types only)
  test/               vitest unit tests for the pure logic above
src/
  App.tsx             tabs
  QrTab.tsx RequestTab.tsx   the two tabs; RequestTab shows PresentTab (saved request) or BuildTab (credential schema)
  PresentTab.tsx BuildTab.tsx   the two request forms
  VpFlowView.tsx      QR, progress and result of a presentation request (shared by Present and Build)
  ResultPanel.tsx     verdict, checks, trust, reasons, claims
  api.ts vpRequest.ts useVpFlow.ts        calls to /api and the request/poll state machine
  qrPayload.ts qrScan.ts                  QR content classification, BarcodeDetector helpers
  i18n/               dictionaries and provider
Dockerfile            builds SPA + BFF, runs one Node process
verifier.config.example.json  trusted-issuers.example.json  .env.example
```

## History

The earlier Education portal, the theatre, transport and bank demo pages and `useCheckSequence.ts` were replaced (deleted) on `develop` by this configurable verifier. The sector demo lives on its own branch.

## Limitations

- mdoc, Data Integrity beyond what credentials-service supports, status lists and issuer methods other than what core resolves are the upstream's responsibility; this app shows `NOT_CHECKED` or `UNSUPPORTED_FORMAT` until core reports them.
- Holder binding is checked only for presentations. A scanned credential shows it as not checked; to verify that a wallet holder controls an SD-JWT credential, use the presentation tab.
- A credential that carries no validity dates cannot be affirmed as in-date, so it is `INCOMPLETE`.
