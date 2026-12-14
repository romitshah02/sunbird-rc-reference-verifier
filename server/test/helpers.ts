// Builders for unsigned test credentials. The signature segment is a placeholder: the BFF only
// decodes locally; signature checking is credentials-service's job.
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')

const DEFAULT_HEADER = { alg: 'EdDSA', typ: 'JWT' }

export const jwt = (payload: unknown, header: unknown = DEFAULT_HEADER) =>
  `${b64(header)}.${b64(payload)}.c2ln`

export const disclosure = (name: string, value: unknown) => b64(['salt', name, value])

// A realistic entry of GET {schema service}/credential-schema/oid4vci-configs.
export const oid4vciEntry = {
  schemaId: 'did:schema:1f2e3d4c',
  version: '1.0.0',
  name: 'UniversityDegree',
  type: 'https://w3c-ccg.github.io/vc-json-schemas/',
  tags: ['education'],
  formats: ['vc+sd-jwt', 'jwt_vc_json', 'ldp_vc', 'mso_mdoc'],
  vct: 'https://example.org/vct/university-degree',
  display: [{ name: 'University Degree', locale: 'en' }],
  schema: {
    $id: 'University-Degree-1.0',
    type: 'object',
    properties: {
      name: { type: 'string' },
      degree: { type: 'string' },
      gpa: { type: 'number' },
      address: { type: 'object', properties: { city: { type: 'string' } } },
      courses: { type: 'array', items: { type: 'string' } },
      nickname: { type: ['string', 'null'] },
    },
    required: ['name', 'degree'],
  },
  author: 'did:rcw:abc',
}
