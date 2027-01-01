/**
 * The only upstream calls that the stock feed needs. Yahoo does not send the headers that let a web page read its
 * answers, so a small server has to ask on the page's behalf. Shared by the Node server and the Cloudflare Worker.
 * Only these fixed paths are forwarded, so it cannot be used as an open proxy.
 */
const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']
const INTERVALS = new Set(['1m', '5m', '15m', '30m', '60m', '1d', '1wk', '1mo'])
const SYMBOL = /^[A-Za-z0-9.^=_&-]{1,24}$/
const LISTS = new Set([
  'large_cap_stocks', 'most_actives', 'day_gainers', 'day_losers', 'growth_technology_stocks', 'undervalued_large_caps', 'aggressive_small_caps', 'most_shorted_stocks', 'most_actives_etfs',
  'ms_technology', 'ms_communication_services', 'ms_consumer_cyclical', 'ms_financial_services', 'ms_healthcare', 'ms_industrials', 'ms_consumer_defensive', 'ms_energy', 'ms_basic_materials', 'ms_utilities', 'ms_real_estate',
])
const FIELDS = 'symbol,longName,shortName,marketCap,regularMarketPrice,regularMarketChangePercent,regularMarketVolume,regularMarketDayHigh,regularMarketDayLow,regularMarketTime'

/** Build the upstream path for a request, or an error to return. `ttl` is how many seconds an answer may be shared. */
export function plan(path, q) {
  if (path === '/api/yahoo/chart') {
    const s = q.get('symbol') ?? '', i = q.get('interval') ?? '', a = q.get('period1') ?? '', b = q.get('period2') ?? ''
    if (!SYMBOL.test(s)) return { status: 400, error: 'Invalid symbol' }
    if (!INTERVALS.has(i)) return { status: 400, error: 'Invalid interval' }
    if (!/^\d{1,11}$/.test(a) || !/^\d{1,11}$/.test(b)) return { status: 400, error: 'Invalid period' }
    return { url: `/v8/finance/chart/${encodeURIComponent(s)}?interval=${i}&period1=${a}&period2=${b}&includePrePost=false&events=div%2Csplits`, ttl: 10 }
  }
  if (path === '/api/yahoo/quotes') {
    const s = (q.get('symbols') ?? '').split(',')
    // Yahoo accepts at most 20 at a time.
    if (s.length > 20 || !s.every(x => SYMBOL.test(x))) return { status: 400, error: 'Invalid symbols' }
    return { url: `/v7/finance/spark?symbols=${s.map(encodeURIComponent).join(',')}&range=1d&interval=1d`, ttl: 15 }
  }
  if (path === '/api/yahoo/list') {
    const id = q.get('id') ?? '', n = Number(q.get('count') ?? 50)
    if (!LISTS.has(id)) return { status: 400, error: 'Unknown list' }
    if (!Number.isInteger(n) || n < 1 || n > 250) return { status: 400, error: 'Invalid count' }
    return { url: `/v1/finance/screener/predefined/saved?scrIds=${id}&count=${n}&fields=${FIELDS}`, ttl: 60 }
  }
  if (path === '/api/yahoo/search') {
    const t = (q.get('q') ?? '').trim().slice(0, 60)
    if (!t) return { empty: { quotes: [] } }
    return { url: `/v1/finance/search?q=${encodeURIComponent(t)}&quotesCount=20&newsCount=0&listsCount=0`, ttl: 3600 }
  }
  return { status: 404, error: 'Not found' }
}

/** Name under which an answer is kept. Periods move on all the time, so they are rounded: many charts of one stock then share an answer. */
export const keyOf = url => url.replace(/period2=(\d+)/, (_, t) => `period2=${Math.floor(t / 60)}`).replace(/period1=(\d+)/, (_, t) => `period1=${Math.floor(t / 60)}`)

/** Answers kept in memory for a short time. Questions that arrive together share one call to Yahoo. */
export function shared(max = 500) {
  const kept = new Map()
  return async (p, get) => {
    const key = keyOf(p.url), hit = kept.get(key)
    if (hit && hit.until > Date.now()) return hit.value
    const value = get(key)
    kept.delete(key)
    kept.set(key, { value, until: Date.now() + p.ttl * 1000 })
    if (kept.size > max) kept.delete(kept.keys().next().value)
    const r = await value
    if ((r.status !== 200 || r.brief) && kept.get(key)?.value === value) kept.delete(key)
    return r
  }
}

/** The host to ask first. One that does not answer at all goes to the back, so that not every question waits for it. */
let front = 0
/** Ask Yahoo, trying again on the second host if the first one fails. Returns { status, body }, and `brief` for an answer not worth keeping. */
export async function ask(url, fetcher = fetch) {
  let last = { status: 502, body: JSON.stringify({ error: 'Yahoo Finance did not answer' }) }, none = null
  for (const k of [front, 1 - front]) {
    try {
      const r = await fetcher(HOSTS[k] + url, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' }, signal: AbortSignal.timeout(10000) })
      const body = await r.text()
      // Yahoo sometimes wraps a passing fault in a normal answer.
      if (r.ok) { 
        if (!/^\s*[[{]/.test(body) || /"code":"Internal Server Error"/.test(body.slice(0, 200))) continue
        // A search that took too long inside Yahoo comes back empty, as if there were no such company.
        if (url.startsWith('/v1/finance/search') && /"quotes":\[\]/.test(body)) { none = { status: 200, body, brief: true }; continue }
        return { status: 200, body }
      }
      let msg = ''
      try { const j = JSON.parse(body); msg = j?.chart?.error?.description ?? '' } catch { /* not JSON */ }
      last = { status: r.status === 404 || r.status === 400 || r.status === 422 ? 404 : r.status === 429 ? 429 : 502, body: JSON.stringify({ error: msg || (r.status === 429 ? 'Yahoo Finance is limiting requests' : r.status === 404 ? 'Yahoo Finance does not list this symbol' : 'Yahoo Finance did not answer') }) }
      if (last.status === 404) return last
    } catch { if (k === front) front = 1 - k }
  }
  return none ?? last
}
