#!/usr/bin/env node
/** Serves the built app and the stock proxy. No dependencies. Usage: node server/index.mjs [--port 8080] [--host 127.0.0.1] */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ask, plan } from './yahoo.mjs'

const ROOT = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' }
const cache = new Map()

async function api(u, fetcher) {
  if (u.pathname === '/api/health') return { status: 200, body: '{"ok":true}' }
  const p = plan(u.pathname, u.searchParams)
  if (p.error) return { status: p.status, body: JSON.stringify({ error: p.error }) }
  if (p.empty) return { status: 200, body: JSON.stringify(p.empty) }
  // Periods move every second, so round them: 16 charts of one symbol then share an answer.
  const key = p.url.replace(/period2=(\d+)/, (_, t) => `period2=${Math.floor(t / 10)}`).replace(/period1=(\d+)/, (_, t) => `period1=${Math.floor(t / 60)}`), hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value
  const value = ask(p.url, fetcher)
  cache.set(key, { value, until: Date.now() + p.ttl * 1000 })
  if (cache.size > 500) cache.delete(cache.keys().next().value)
  const r = await value
  if (r.status !== 200) cache.delete(key)
  return r
}

export function makeServer({ root = ROOT, fetcher } = {}) {
  return createServer(async (req, res) => {
    const send = (status, body, type = 'application/json', extra = {}) => { res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', ...extra }); res.end(req.method === 'HEAD' ? undefined : body) }
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, '{"error":"Method not allowed"}')
      const u = new URL(req.url, 'http://localhost')
      if (u.pathname.startsWith('/api/')) { const r = await api(u, fetcher); return send(r.status, r.body, 'application/json', { 'cache-control': 'no-store' }) }
      let f = normalize(join(root, decodeURIComponent(u.pathname)))
      if (f !== root && !f.startsWith(root + sep)) return send(403, 'Forbidden', 'text/plain')
      let s = await stat(f).catch(() => null)
      if (s?.isDirectory()) { f = join(f, 'index.html'); s = await stat(f).catch(() => null) }
      if (!s) return u.pathname === '/' ? send(503, 'The app is not built yet. Run: npm run build', 'text/plain') : send(404, 'Not found', 'text/plain')
      res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'content-length': s.size, 'x-content-type-options': 'nosniff', 'cache-control': u.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
      if (req.method === 'HEAD') return res.end()
      createReadStream(f).on('error', () => res.destroy()).pipe(res)
    } catch { if (!res.headersSent) send(400, '{"error":"Bad request"}'); else res.destroy() }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d }
  const port = +arg('port', process.env.PORT ?? 8080), host = arg('host', process.env.HOST ?? '127.0.0.1')
  makeServer().on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: npm start -- --port ${port + 1}` : e.message); process.exit(1) }).listen(port, host, () => console.log(`TA Vision is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`))
}
