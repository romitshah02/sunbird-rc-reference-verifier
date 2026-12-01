import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [react()],
  server: {
    // Listen on IPv4 loopback: Tailscale serve/funnel forwards to 127.0.0.1, while Vite's default
    // `localhost` can bind IPv6 only (::1), which makes the tunnel answer 502.
    host: '127.0.0.1',
    // Allow the Tailscale hostname (and subdomains); Vite blocks unknown Host headers otherwise.
    allowedHosts: ['.ts.net'],
    // The BFF (server/) runs on 3600 in dev; the SPA only ever calls relative /api URLs.
    proxy: { '/api': 'http://localhost:3600' },
  },
})
