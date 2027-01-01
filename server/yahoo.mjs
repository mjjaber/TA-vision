/**
 * The only two upstream calls that the stock feed needs. Yahoo does not send the headers that let a web page
 * read its answers, so a small server has to ask on the page's behalf. Shared by the Node server and the
 * Cloudflare Worker. Only these fixed paths are forwarded, so it cannot be used as an open proxy.
 */
const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']
const INTERVALS = new Set(['1m', '5m', '15m', '30m', '60m', '1d', '1wk', '1mo'])

/** Build the upstream path for a request, or an error to return. */
export function plan(path, q) {
  if (path === '/api/yahoo/chart') {
    const s = q.get('symbol') ?? '', i = q.get('interval') ?? '', a = q.get('period1') ?? '', b = q.get('period2') ?? ''
    if (!/^[A-Za-z0-9.^=_-]{1,24}$/.test(s)) return { status: 400, error: 'Invalid symbol' }
    if (!INTERVALS.has(i)) return { status: 400, error: 'Invalid interval' }
    if (!/^\d{1,11}$/.test(a) || !/^\d{1,11}$/.test(b)) return { status: 400, error: 'Invalid period' }
    return { url: `/v8/finance/chart/${encodeURIComponent(s)}?interval=${i}&period1=${a}&period2=${b}&includePrePost=false`, ttl: 10 }
  }
  if (path === '/api/yahoo/search') {
    const t = (q.get('q') ?? '').trim().slice(0, 60)
    if (!t) return { empty: { quotes: [] } }
    return { url: `/v1/finance/search?q=${encodeURIComponent(t)}&quotesCount=20&newsCount=0&listsCount=0`, ttl: 3600 }
  }
  return { status: 404, error: 'Not found' }
}

/** Ask Yahoo, trying the second host if the first one fails. Returns { status, body }. */
export async function ask(url, fetcher = fetch) {
  let last = { status: 502, body: JSON.stringify({ error: 'Yahoo Finance did not answer' }) }
  for (const h of HOSTS) {
    try {
      const r = await fetcher(h + url, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' }, signal: AbortSignal.timeout(10000) })
      const body = await r.text()
      if (r.ok) { try { JSON.parse(body); return { status: 200, body } } catch { continue } }
      let msg = ''
      try { msg = JSON.parse(body)?.chart?.error?.description ?? '' } catch { /* not JSON */ }
      last = { status: r.status === 404 || r.status === 400 || r.status === 422 ? 404 : r.status === 429 ? 429 : 502, body: JSON.stringify({ error: msg || (r.status === 429 ? 'Yahoo Finance is limiting requests' : r.status === 404 ? 'Yahoo Finance does not list this symbol' : 'Yahoo Finance did not answer') }) }
      if (last.status === 404) return last
    } catch { /* try the next host */ }
  }
  return last
}
