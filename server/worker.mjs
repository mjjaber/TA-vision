/**
 * The same stock proxy as a Cloudflare Worker, for when the app itself is on static hosting.
 * Deploy: npx wrangler deploy server/worker.mjs --name ta-vision-proxy --compatibility-date 2026-01-01 --var ALLOW:https://your-site.example
 * Then put the worker's address in the app under Settings, Stock proxy address.
 */
import { ask, plan } from './yahoo.mjs'

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), from = req.headers.get('origin') ?? ''
    const allow = (env.ALLOW ?? '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean)
    // Without ALLOW any page may use the proxy, and your free quota with it.
    const head = { 'content-type': 'application/json', 'access-control-allow-origin': allow.length ? (allow.includes(from) ? from : allow[0]) : '*', vary: 'origin' }
    const send = (status, body) => new Response(body, { status, headers: head })
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...head, 'access-control-allow-methods': 'GET' } })
    if (req.method !== 'GET') return send(405, '{"error":"Method not allowed"}')
    if (allow.length && !allow.includes(from)) return send(403, '{"error":"This site may not use the proxy"}')
    if (u.pathname === '/api/health') return send(200, '{"ok":true}')
    const p = plan(u.pathname, u.searchParams)
    if (p.error) return send(p.status, JSON.stringify({ error: p.error }))
    if (p.empty) return send(200, JSON.stringify(p.empty))
    const key = new Request(`https://cache.local${p.url}`), hit = await caches.default.match(key)
    if (hit) return send(200, await hit.text())
    const r = await ask(p.url)
    if (r.status === 200) ctx.waitUntil(caches.default.put(key, new Response(r.body, { headers: { 'cache-control': `max-age=${p.ttl}` } })))
    return send(r.status, r.body)
  },
}
