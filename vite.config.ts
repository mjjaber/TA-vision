import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

/** What a phone or computer needs to install the site as an app. The single file has no other files beside it. */
const app = (): Plugin => ({ name: 'app', transformIndexHtml: () => [{ tag: 'link', attrs: { rel: 'manifest', href: './app.webmanifest' }, injectTo: 'head' }, { tag: 'link', attrs: { rel: 'apple-touch-icon', href: './icon-180.png' }, injectTo: 'head' }] })

/** The built page may run only its own code. It may still ask any address for data, because stock connections and alert webhooks are the person's choice. */
const RULES = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src *; object-src 'none'; base-uri 'none'; form-action 'none'"
const policy = (): Plugin => ({ name: 'policy', apply: 'build', transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: RULES }, injectTo: 'head-prepend' }] })

/** `--mode single` builds one self-contained HTML file that starts on simulated data. */
export default defineConfig(({ mode }) => ({
  base: './',
  publicDir: mode === 'single' ? false : 'public',
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : [policy(), app()])],
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist', target: 'es2022', chunkSizeWarningLimit: 1200, license: mode === 'single' ? false : { fileName: 'licenses.md' } },
  // In development the stock proxy runs beside Vite: node server/index.mjs --port 8787
  server: { proxy: { '/api': 'http://localhost:8787' } },
  // The hourly price job runs the tests as well, sometimes on a slow machine. Some of them play through whole trading days.
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
}))
