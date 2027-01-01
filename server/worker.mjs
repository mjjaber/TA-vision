/**
 * The stock connection as a Cloudflare Worker. wrangler.jsonc deploys it together with the app, so that the Worker's own
 * address is a complete site. Sites named in ALLOW, separated by commas, may use the connection too. Anything after
 * the host name is ignored there.
 */
import { ask, plan, shared } from './yahoo.mjs'

const keep = shared(300)

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), from = req.headers.get('origin') ?? ''
    const allow = (env.ALLOW ?? '').split(',').map(s => s.trim().toLowerCase().replace(/^(https?:\/\/[^/]+)\/.*$/, '$1')).filter(Boolean)
    // Browsers leave the origin out when a page asks its own site. Older ones only say which page asked.
    const own = from === u.origin || (!from && (req.headers.get('sec-fetch-site') === 'same-origin' || (req.headers.get('referer') ?? '').startsWith(`${u.origin}/`)))
    const head = { 'content-type': 'application/json', 'access-control-allow-origin': !allow.length ? '*' : allow.includes(from) ? from : u.origin, vary: 'origin', 'x-content-type-options': 'nosniff' }
    const send = (status, body) => new Response(body, { status, headers: head })
    if (!u.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : send(404, '{"error":"Not found"}')
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...head, 'access-control-allow-methods': 'GET' } })
    if (req.method !== 'GET') return send(405, '{"error":"Method not allowed"}')
    if (u.pathname === '/api/health') return send(200, '{"ok":true}')
    // Without ALLOW any site may use this, and your free quota with it.
    if (allow.length && !own && !allow.includes(from)) return send(403, '{"error":"This site may not use this stock connection. Its owner has to add the address to ALLOW."}')
    const p = plan(u.pathname, u.searchParams)
    if (p.error) return send(p.status, JSON.stringify({ error: p.error }))
    if (p.empty) return send(200, JSON.stringify(p.empty))
    const r = await keep(p, async key => {
      // Memory belongs to one running copy of this Worker. The cache is shared by all copies in the same place.
      const at = new Request(`https://cache.local${key}`), hit = await caches.default.match(at)
      if (hit) return { status: 200, body: await hit.text() }
      const a = await ask(p.url)
      if (a.status === 200 && !a.brief) ctx.waitUntil(caches.default.put(at, new Response(a.body, { headers: { 'cache-control': `max-age=${p.ttl}` } })))
      return a
    })
    return send(r.status, r.body)
  },
}
