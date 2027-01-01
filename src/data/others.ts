import { bucketStart, iv, type Interval } from '../engine/intervals'
import type { Bar } from '../engine/types'
import { FeedError, getJson, Hub, jitter, poll, type Provider, type Quote, type Stop, type SymbolInfo } from './provider'

/* ------------------------------------------------------------ Coinbase */

const CB = ['https://api.exchange.coinbase.com']
const cbHub = new Hub({
  urls: ['wss://ws-feed.exchange.coinbase.com'],
  encode: (ks, on) => {
    const by = new Map<string, string[]>()
    for (const k of ks) { const [ch, p] = k.split('|'); by.set(ch, [...(by.get(ch) ?? []), p]) }
    return [JSON.stringify({ type: on ? 'subscribe' : 'unsubscribe', channels: [...by].map(([name, product_ids]) => ({ name, product_ids })) })]
  },
  route: m => (m.type === 'ticker' ? `ticker|${m.product_id}` : m.type === 'match' ? `matches|${m.product_id}` : null),
})
let cbList: Promise<SymbolInfo[]> | null = null
/** Build live bars from individual trades. */
function barsFromTrades(i: Interval, seed: Bar | null, emit: (b: Bar) => void) {
  let cur = seed
  return (t: number, p: number, q: number, buy: boolean) => {
    const s = bucketStart(t, i)
    if (!cur || s > cur.t) cur = { t: s, o: p, h: p, l: p, c: p, v: q, b: buy ? q : 0 }
    else if (s < cur.t) return
    else cur = { ...cur, h: Math.max(cur.h, p), l: Math.min(cur.l, p), c: p, v: cur.v + q, b: cur.b === undefined ? undefined : cur.b + (buy ? q : 0) }
    emit(cur)
  }
}
export const coinbase: Provider = {
  id: 'COINBASE', name: 'Coinbase', note: 'Crypto spot in USD, real time', intervals: ['1m', '5m', '15m', '1h', '6h', '1D'],
  async history(sym, i, { end, limit }) {
    const out: Bar[] = []
    // The API returns at most 300 candles per call.
    let to = end ?? Date.now() + i.ms
    for (let k = 0; k < Math.ceil(limit / 300); k++) {
      const from = to - 300 * i.ms
      const r = await getJson<number[][]>(CB, `/products/${encodeURIComponent(sym)}/candles?granularity=${i.ms / 1000}&start=${new Date(from).toISOString()}&end=${new Date(to - 1).toISOString()}`, 'Coinbase')
      const bs = r.map(x => ({ t: x[0] * 1000, l: x[1], h: x[2], o: x[3], c: x[4], v: x[5] })).filter(b => b.t < to && b.t >= from).sort((a, b) => a.t - b.t)
      if (!bs.length) break
      out.unshift(...bs)
      to = from
    }
    return out
  },
  stream(sym, i, cb, st) {
    let feed: ReturnType<typeof barsFromTrades> | null = null
    const queue: [number, number, number, boolean][] = []
    let off = false
    this.history(sym, i, { limit: 2 }).catch(() => []).then(h => { if (off) return; feed = barsFromTrades(i, h[h.length - 1] ?? null, cb); queue.forEach(a => feed!(...a)) })
    // `side` is the resting order's side, so a resting sell means an aggressive buy.
    const stop = cbHub.on(`matches|${sym}`, m => { const a: [number, number, number, boolean] = [Date.parse(m.time), +m.price, +m.size, m.side === 'sell']; if (feed) feed(...a); else queue.push(a) }, st)
    return () => { off = true; stop() }
  },
  quotes(syms, cb) {
    const offs = syms.map(s => cbHub.on(`ticker|${s}`, m => cb({ symbol: `COINBASE:${s}`, price: +m.price, chg: +m.open_24h ? (+m.price / +m.open_24h - 1) * 100 : 0, vol: +m.volume_24h * +m.price, high: +m.high_24h, low: +m.low_24h, t: Date.parse(m.time) })))
    return () => offs.forEach(f => f())
  },
  async search(q) {
    const all = await (cbList ??= getJson<any[]>(CB, '/products', 'Coinbase').then(r => r.filter(p => p.status === 'online').map(p => ({ id: `COINBASE:${p.id}`, name: `${p.base_currency} / ${p.quote_currency}`, kind: 'Crypto', exchange: 'Coinbase' }))).catch(e => { cbList = null; throw e }))
    const t = q.replace(/[\s/:-]/g, '').toUpperCase()
    const k = (s: SymbolInfo) => s.id.slice(9).replace('-', '')
    return all.filter(s => k(s).includes(t)).sort((a, b) => +!k(a).startsWith(t) - +!k(b).startsWith(t) || +!k(a).endsWith('USD') - +!k(b).endsWith('USD') || a.id.length - b.id.length).slice(0, 20)
  },
}

/* ------------------------------------------------------------ Kraken: crypto and spot FX */

const KQ = ['USDT', 'USDC', 'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'BTC', 'ETH']
const krPair = (s: string) => { const q = KQ.find(x => s.endsWith(x) && s.length > x.length); return q ? `${s.slice(0, -q.length)}/${q}` : s }
const krSocket = () => new Hub({
  urls: ['wss://ws.kraken.com/v2'],
  encode: (ks, on) => {
    const by = new Map<string, string[]>()
    for (const k of ks) { const [ch, p, i] = k.split('|'); const g = `${ch}|${i ?? ''}`; by.set(g, [...(by.get(g) ?? []), p]) }
    return [...by].map(([g, symbol]) => { const [channel, i] = g.split('|'); return JSON.stringify({ method: on ? 'subscribe' : 'unsubscribe', params: channel === 'instrument' ? { channel, snapshot: true } : { channel, symbol, ...(i ? { interval: +i } : {}), ...(on ? { snapshot: true } : {}) } }) })
  },
  route: m => (m.channel === 'ohlc' && m.data?.length ? `ohlc|${m.data[0].symbol}|${m.data[0].interval}` : m.channel === 'ticker' && m.data?.length ? `ticker|${m.data[0].symbol}` : m.channel === 'instrument' ? 'instrument|' : null),
})
const krHub = krSocket()
// Kraken allows one bar interval per pair on a connection, so each interval gets its own.
const krHubs = new Map<number, Hub>()
const krBars = (min: number) => { let h = krHubs.get(min); if (!h) krHubs.set(min, (h = krSocket())); return h }
const krBar = (d: any): Bar => ({ t: Date.parse(d.interval_begin), o: d.open, h: d.high, l: d.low, c: d.close, v: d.volume })
const once = <T>(sub: (done: (v: T) => void, fail: (e: Error) => void) => Stop, ms = 12000, msg = 'No answer') => new Promise<T>((res, rej) => {
  let stop: Stop = () => {}
  const t = setTimeout(() => { stop(); rej(new FeedError(msg)) }, ms)
  const end = (f: () => void) => { clearTimeout(t); setTimeout(() => stop()); f() }
  stop = sub(v => end(() => res(v)), e => end(() => rej(e)))
})
let krList: Promise<SymbolInfo[]> | null = null
const FX = new Set(['EUR', 'GBP', 'AUD', 'USD', 'CHF', 'CAD', 'JPY'])
export const kraken: Provider = {
  // Kraken's own weekly bars start on Thursday, so weeks are built from days to match every other source.
  id: 'KRAKEN', name: 'Kraken', note: 'Crypto and major FX pairs, real time, last 720 bars', intervals: ['1m', '5m', '15m', '30m', '1h', '4h', '1D'],
  async history(sym, i, { end, limit }) {
    const pair = krPair(sym), r = await getJson<any>(['https://api.kraken.com'], `/0/public/OHLC?pair=${encodeURIComponent(pair)}&interval=${i.ms / 60000}`, 'Kraken')
    if (r.error?.length) throw /Unknown asset pair/.test(r.error[0]) ? new FeedError(`Kraken does not list ${pair}.`, 'symbol') : new FeedError(/limit|Too many/i.test(r.error[0]) ? 'Kraken is limiting requests. Wait a minute and try again.' : `Kraken answered: ${r.error[0]}`, 'limit')
    const rows = Object.entries(r.result ?? {}).find(([k]) => k !== 'last')?.[1] as any[][] | undefined
    return (rows ?? []).map(x => ({ t: x[0] * 1000, o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[6] })).filter(b => !end || b.t < end).slice(-limit)
  },
  stream: (sym, i, cb, st) => krBars(i.ms / 60000).on(`ohlc|${krPair(sym)}|${i.ms / 60000}`, m => { if (m.type === 'update') m.data.forEach((d: any) => cb(krBar(d))) }, st),
  quotes(syms, cb) {
    const offs = syms.map(s => krHub.on(`ticker|${krPair(s)}`, m => { const d = m.data[0]; cb({ symbol: `KRAKEN:${s}`, price: d.last, chg: d.change_pct, vol: d.volume * d.last, high: d.high, low: d.low, t: Date.now() }) }))
    return () => offs.forEach(f => f())
  },
  async search(q) {
    const all = await (krList ??= once<SymbolInfo[]>(ok => krHub.on('instrument|', m => { if (m.type === 'snapshot') ok(m.data.pairs.filter((p: any) => p.status === 'online').map((p: any) => ({ id: `KRAKEN:${p.symbol.replace('/', '')}`, name: p.symbol.replace('/', ' / '), kind: FX.has(p.base) && FX.has(p.quote) ? 'Forex' : 'Crypto', exchange: 'Kraken' }))) })).catch(e => { krList = null; throw e }))
    const t = q.replace(/[\s/:-]/g, '').toUpperCase()
    return all.filter(s => s.id.slice(7).includes(t)).sort((a, b) => +!a.id.slice(7).startsWith(t) - +!b.id.slice(7).startsWith(t) || a.id.length - b.id.length).slice(0, 20)
  },
}

/* ------------------------------------------------------------ Yahoo through the bundled proxy */

let proxyBase = ''
export const setProxy = (url: string) => { proxyBase = url.replace(/\/+$/, '') }
const yBase = () => [proxyBase || (typeof location !== 'undefined' ? location.origin : '')]
const Y_SPAN: Record<string, number> = { '1m': 7, '5m': 59, '15m': 59, '30m': 59, '1h': 729 }
const yWire = (k: string) => ({ '1h': '60m', '1D': '1d', '1W': '1wk', '1M': '1mo' })[k] ?? k
const NEED_PROXY = 'Stocks need the free proxy that ships with this app. Run "npm start", or add your proxy address in Settings.'
async function yahoo(path: string) {
  try {
    const r = await getJson<any>(yBase(), path, 'the stock proxy')
    if (!r || typeof r !== 'object') throw new FeedError(NEED_PROXY, 'setup')
    return r
  } catch (e) {
    if (e instanceof FeedError && e.kind === 'limit') throw e
    if (e instanceof FeedError && e.kind === 'symbol' && !/does not know/.test(e.message)) throw e
    throw new FeedError(NEED_PROXY, 'setup')
  }
}
/**
 * Turn a Yahoo chart answer into bars. Its last row is often not a bar but a snapshot of the current price, stamped
 * with the time of the last trade, so it has to be folded into the bar it belongs to.
 */
export function yahooBars(x: any, i: Interval): Bar[] {
  const q = x.indicators?.quote?.[0], ts: number[] = x.timestamp ?? [], m = x.meta ?? {}, out: Bar[] = []
  if (!q?.open) return out
  const day = i.ms >= 864e5, p10 = 10 ** Math.max(2, Math.min(8, m.priceHint ?? 2)), rd = (v: number) => Math.round(v * p10) / p10
  // The exchange's own date. The two spare hours cover a clock change since the bar was made.
  const date = (t: number) => bucketStart((t + (m.gmtoffset ?? 0) + 7200) * 1000, i)
  const hasVol = (q.volume ?? []).some((v: number) => v > 0)
  ts.forEach((s, k) => {
    if (q.open[k] == null || q.close[k] == null) return
    const b: Bar = { t: day ? date(s) : s * 1000, o: rd(q.open[k]), h: rd(q.high[k] ?? q.close[k]), l: rd(q.low[k] ?? q.close[k]), c: rd(q.close[k]), v: q.volume?.[k] ?? 0 }
    const prev = out[out.length - 1]
    if (prev && !day && k === ts.length - 1) {
      const atClose = hasVol && !b.v && b.h === b.l && Math.abs(s - (m.regularMarketTime ?? 0)) <= 60
      b.t = atClose && b.t - prev.t <= i.ms ? prev.t : prev.t + Math.floor((b.t - prev.t) / i.ms) * i.ms
    }
    // The snapshot's volume is already part of the running bar.
    if (prev && b.t <= prev.t) { prev.h = Math.max(prev.h, b.h); prev.l = Math.min(prev.l, b.l); prev.c = b.c; prev.v = Math.max(prev.v, b.v) } else out.push(b)
  })
  return out
}
async function yChart(sym: string, i: Interval, from: number, to: number): Promise<{ bars: Bar[]; meta: any }> {
  const r = await yahoo(`/api/yahoo/chart?symbol=${encodeURIComponent(sym)}&interval=${yWire(i.key)}&period1=${Math.floor(from / 1000)}&period2=${Math.ceil(to / 1000)}`)
  const x = r.chart?.result?.[0]
  if (!x) throw new FeedError(r.chart?.error?.description ?? `No data for ${sym}.`, 'symbol')
  return { bars: yahooBars(x, i), meta: x.meta }
}
export const yahooProvider: Provider = {
  id: 'STOCK', name: 'Stocks', note: 'Stocks, ETFs, indices, FX and futures from Yahoo Finance, often delayed', intervals: ['1m', '5m', '15m', '30m', '1h', '1D', '1W', '1M'], session: true,
  async history(sym, i, { end, limit }) {
    const now = Date.now(), to = end ?? now + 864e5
    const span = Y_SPAN[i.key]
    const floor = span ? now - span * 864e5 : 0
    if (to <= floor) return []
    // Markets trade about a fifth of the time, so ask for a longer window than bars × interval.
    const want = span ? Math.max(floor, to - limit * i.ms * 5) : Math.max(0, to - limit * i.ms * 1.5)
    return (await yChart(sym, i, want, to)).bars.filter(b => b.t < to)
  },
  stream(sym, i, cb, st) {
    return poll(() => { yChart(sym, i, Date.now() - Math.max(5 * 864e5, 3 * i.ms), Date.now() + 6e4).then(r => { st(true); r.bars.slice(-2).forEach(cb) }, () => st(false)) }, jitter(15000))
  },
  // Percent change is measured against the prior daily bar: the meta block's previous close is relative to the requested range.
  quotes: (syms, cb) => poll(() => {
    for (const s of syms) yChart(s, iv('1D'), Date.now() - 10 * 864e5, Date.now() + 6e4).then(({ bars, meta: m }) => {
      const p = m.regularMarketPrice ?? bars.at(-1)?.c, prev = bars.length > 1 ? bars[bars.length - 2].c : m.chartPreviousClose
      if (p) cb({ symbol: `STOCK:${s}`, price: p, chg: prev ? (p / prev - 1) * 100 : 0, vol: bars.at(-1)?.v, high: m.regularMarketDayHigh, low: m.regularMarketDayLow, t: (m.regularMarketTime ?? Date.now() / 1000) * 1000 })
    }, () => {})
  }, jitter(30000)),
  async search(q) {
    const r = await yahoo(`/api/yahoo/search?q=${encodeURIComponent(q)}`)
    return (r.quotes ?? []).filter((x: any) => x.symbol).map((x: any) => ({ id: `STOCK:${x.symbol}`, name: x.shortname ?? x.longname ?? x.symbol, kind: x.typeDisp ?? x.quoteType ?? 'Stock', exchange: x.exchDisp ?? x.exchange ?? '' }))
  },
}
/* ------------------------------------------------------------ Twelve Data, with the person's own free key */

let tdKey = ''
export const setTwelveKey = (k: string) => { tdKey = k.trim() }
const tdWire = (k: string) => ({ '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '45m': '45min', '1h': '1h', '2h': '2h', '4h': '4h', '1D': '1day', '1W': '1week', '1M': '1month' })[k] ?? k
async function td(path: string) {
  const r = await getJson<any>(['https://api.twelvedata.com'], path, 'Twelve Data')
  if (r.status === 'error') throw new FeedError(r.code === 429 ? 'Your Twelve Data key has used its free quota for now.' : r.message, r.code === 429 ? 'limit' : 'symbol')
  return r
}
const needKey = () => { if (!tdKey) throw new FeedError('Add your free Twelve Data key in Settings to use this source.', 'setup'); return `&apikey=${encodeURIComponent(tdKey)}` }
export const twelve: Provider = {
  id: 'TD', name: 'Twelve Data', note: 'Stocks, ETFs and FX with your own free API key', intervals: ['1m', '5m', '15m', '30m', '45m', '1h', '2h', '4h', '1D', '1W', '1M'], session: true,
  async history(sym, i, { end, limit }) {
    const k = needKey()
    const r = await td(`/time_series?symbol=${encodeURIComponent(sym)}&interval=${tdWire(i.key)}&outputsize=${Math.min(5000, limit)}&order=ASC&timezone=UTC${end ? `&end_date=${new Date(end - 1000).toISOString().slice(0, 19)}` : ''}${k}`)
    return (r.values ?? []).map((v: any) => ({ t: Date.parse(v.datetime.length > 10 ? `${v.datetime.replace(' ', 'T')}Z` : `${v.datetime}T00:00:00Z`), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +(v.volume ?? 0) })).filter((b: Bar) => !end || b.t < end)
  },
  // The free plan allows eight requests a minute, so updates are spaced out.
  stream(sym, i, cb, st) { return poll(() => { this.history(sym, i, { limit: 2 }).then(b => { st(true); b.forEach(cb) }, () => st(false)) }, jitter(60000)) },
  quotes(syms, cb) {
    return poll(() => { if (!tdKey) return; td(`/quote?symbol=${syms.slice(0, 8).map(encodeURIComponent).join(',')}${needKey()}`).then(r => { for (const q of syms.length === 1 ? [r] : Object.values<any>(r)) if (q?.close) cb({ symbol: `TD:${q.symbol}`, price: +q.close, chg: +q.percent_change, vol: +q.volume, high: +q.high, low: +q.low, t: q.timestamp * 1000 } satisfies Quote) }, () => {}) }, jitter(120000))
  },
  async search(q) { const r = await td(`/symbol_search?symbol=${encodeURIComponent(q)}&outputsize=20`); return r.data.map((x: any) => ({ id: `TD:${x.symbol}`, name: x.instrument_name, kind: x.instrument_type, exchange: x.exchange })) },
}
