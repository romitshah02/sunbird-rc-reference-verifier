import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { buildApp } from './app.js'
import { loadConfig } from './config.js'

// Repo (or image) root: this file is <root>/server/src (tsx) or <root>/server/dist (node).
const root = path.resolve(import.meta.dirname, '..', '..')

// Optional <root>/.env for local runs. Variables already in the environment win.
try {
  process.loadEnvFile(path.join(root, '.env'))
} catch {
  // no .env file
}

const cfg = loadConfig(process.env, {
  baseDir: root,
  readText: (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null),
})

// Serve the built SPA if there is one (Docker image, or `npm run build && npm start`).
// In dev Vite serves the SPA and proxies /api here.
if (!cfg.staticDir && existsSync(path.join(root, 'dist', 'index.html'))) cfg.staticDir = path.join(root, 'dist')

const app = await buildApp(cfg)
await app.listen({ port: cfg.port, host: cfg.host })

// Startup facts only: no credential, token or URL values.
app.log.info(
  {
    presets: cfg.presets.length,
    trustedIssuers: cfg.trusted ? cfg.trusted.issuers.length : 'not configured',
    credentialsService: !!cfg.credentialsBaseUrl,
    oid4vcService: !!cfg.oid4vcBaseUrl,
    oid4vcAuth: cfg.oid4vcOAuth ? 'oauth2 client credentials' : cfg.oid4vcToken ? 'static token' : 'none',
    qrUrlLinks: cfg.qrAllowlist.length > 0,
    serving: cfg.staticDir ? 'api+spa' : 'api only',
  },
  'verifier started',
)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void app.close().then(() => process.exit(0)))
}
