import { bucketStart, type Interval } from '../engine/intervals'
import type { Bar } from '../engine/types'
import { learn } from './names'
import { FeedError, getJson, jitter, loop, type Provider, type Quote, type Ticker } from './provider'

/* ------------------------------------------------------------ Yahoo Finance, through a small proxy */

/** Where the published site finds its proxy. Set when building, so that visitors have nothing to fill in. */
const BUILT_IN = String(import.meta.env?.VITE_STOCK_PROXY ?? '')
let own = ''
const trim = (u: string) => u.trim().replace(/\/+$/, '')
export const setProxy = (url: string) => { own = trim(url) }
const here = () => (typeof location !== 'undefined' ? location.origin : '')
const local = () => typeof location !== 'undefined' && /^(localhost|127\.|\[::1\]|192\.168\.|10\.)/.test(location.hostname)
const notConnected = () => new FeedError(
  own ? 'The stock connection in Settings did not answer. Check its address there.'
  : trim(BUILT_IN) ? 'Stock prices did not answer. Check your internet connection, or try again in a minute.'
  : local() ? 'Stock prices come through the small server in this project. Start the site with "npm start".'
  : 'Stock prices are not connected to this site yet. You can add a connection address in Settings.', trim(BUILT_IN) && !own ? 'network' : 'setup')
async function yahoo(path: string) {
  try { return await getJson<any>((own || trim(BUILT_IN) || here()) + path, 'Yahoo Finance') }
  catch (e) { throw e instanceof FeedError && e.kind !== 'setup' && !/^Cannot reach/.test(e.message) ? e : notConnected() }
}

/** This is a stock site: funds and indices count, currencies, futures and coins do not. */
const KINDS: Record<string, string> = { EQUITY: 'Stock', ETF: 'Fund', MUTUALFUND: 'Fund', INDEX: 'Index' }
const tidy = (n: unknown) => String(n ?? '').split(/\s{2,}/)[0].trim()
const Y_SPAN: Record<string, number> = { '1m': 7, '5m': 59, '15m': 59, '30m': 59, '1h': 729 }
const yWire = (k: string) => ({ '1h': '60m', '1D': '1d', '1W': '1wk', '1M': '1mo' })[k] ?? k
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
/** Times are rounded to the minute, so that viewers of the same chart can share one answer from the proxy. */
const MIN = 6e4, down = (t: number) => Math.floor(t / MIN) * MIN, soon = () => down(Date.now()) + 2 * MIN
async function yChart(sym: string, i: Interval, from: number, to: number): Promise<{ bars: Bar[]; meta: any }> {
  const r = await yahoo(`/api/yahoo/chart?symbol=${encodeURIComponent(sym)}&interval=${yWire(i.key)}&period1=${Math.max(0, down(from) / 1000)}&period2=${Math.ceil(to / 1000)}`)
  const x = r.chart?.result?.[0]
  if (!x) throw new FeedError(r.chart?.error?.description ?? `No data for ${sym}.`, 'symbol')
  if (x.meta?.instrumentType && !KINDS[x.meta.instrumentType]) throw new FeedError(`${sym} is not a stock, fund or index, so it is not available here.`, 'symbol')
  learn([{ symbol: `STOCK:${sym}`, name: tidy(x.meta?.longName ?? x.meta?.shortName) }])
  return { bars: yahooBars(x, i), meta: x.meta ?? {} }
}
/** Is the exchange trading at this moment? Unknown counts as yes, so that updates never stop by mistake. */
export const isOpen = (m: any, now: number) => { const p = m?.currentTradingPeriod?.regular; return !p?.start || (now >= p.start * 1000 - 6e4 && now <= p.end * 1000 + 3e5) }
const quoteOf = (m: any): Quote | null => {
  const p = m?.regularMarketPrice
  if (!(p > 0) || (m.instrumentType && !KINDS[m.instrumentType])) return null
  return { symbol: `STOCK:${m.symbol}`, price: p, chg: m.regularMarketChangePercent ?? (m.chartPreviousClose ? (p / m.chartPreviousClose - 1) * 100 : 0), vol: m.regularMarketVolume || undefined, high: m.regularMarketDayHigh, low: m.regularMarketDayLow, t: (m.regularMarketTime ?? Date.now() / 1000) * 1000, name: tidy(m.longName ?? m.shortName) || undefined }
}
export const yahooProvider: Provider = {
  id: 'STOCK', name: 'Yahoo Finance', note: 'Stocks, funds and indices worldwide. Some exchanges are delayed by 15 minutes or more', intervals: ['1m', '5m', '15m', '30m', '1h', '1D', '1W', '1M'], session: true, every: 30000,
  async history(sym, i, { end, limit }) {
    const now = Date.now(), to = end ?? soon(), span = Y_SPAN[i.key], floor = span ? now - span * 864e5 : 0
    if (to <= floor) return []
    // Markets trade about a fifth of the time, so ask for a longer window than bars × interval.
    const want = span ? Math.max(floor, to - limit * i.ms * 5) : Math.max(0, to - limit * i.ms * 1.5)
    return (await yChart(sym, i, Math.ceil(want / MIN) * MIN, to)).bars.filter(b => b.t < to)
  },
  stream(sym, i, from, cb, st, keep) {
    // The history has just arrived, so the first question can wait.
    st(true)
    let seen = from
    return loop(async () => {
      try {
        const back = seen - Math.max(3 * i.ms, i.ms >= 864e5 ? 6 * 864e5 : 0), r = await yChart(sym, i, Math.max(back, Y_SPAN[i.key] ? Date.now() - Y_SPAN[i.key] * 864e5 : 0), soon())
        st(true)
        // Everything since the last look, because a page in the background may have missed several bars.
        for (const b of r.bars) if (b.t >= seen) { cb(b); seen = b.t }
        return isOpen(r.meta, Date.now()) ? jitter(15000) : 120000
      } catch { st(false); return jitter(30000) }
    }, keep, jitter(15000))
  },
  async quotes(syms) {
    const parts: string[][] = [], all = [...syms].sort()
    for (let k = 0; k < all.length; k += 20) parts.push(all.slice(k, k + 20))
    const rs = await Promise.allSettled(parts.map(p => yahoo(`/api/yahoo/quotes?symbols=${p.map(encodeURIComponent).join(',')}`)))
    const ok = rs.flatMap(r => (r.status === 'fulfilled' ? r.value.spark?.result ?? [] : []))
    // A group of only unknown symbols is refused as a whole. That is an answer, not a failure.
    const bad = rs.find((r): r is PromiseRejectedResult => r.status === 'rejected' && (r.reason as FeedError).kind !== 'symbol')
    if (!ok.length && bad) throw bad.reason
    return ok.map((x: any) => quoteOf({ symbol: x.symbol, ...x.response?.[0]?.meta })).filter((q: Quote | null): q is Quote => !!q)
  },
  async search(q) {
    if (!q) return []
    const r = await yahoo(`/api/yahoo/search?q=${encodeURIComponent(q)}`)
    return (r.quotes ?? []).filter((x: any) => x.symbol && KINDS[x.quoteType]).map((x: any) => ({ id: `STOCK:${x.symbol}`, name: tidy(x.longname ?? x.shortname) || x.symbol, kind: KINDS[x.quoteType], exchange: x.exchDisp ?? x.exchange ?? '' }))
  },
}

/* ------------------------------------------------------------ market lists */

export const SECTORS: { id: string; label: string }[] = [
  { id: 'ms_technology', label: 'Technology' }, { id: 'ms_communication_services', label: 'Communication' }, { id: 'ms_consumer_cyclical', label: 'Consumer goods' }, { id: 'ms_financial_services', label: 'Financial' }, { id: 'ms_healthcare', label: 'Healthcare' }, { id: 'ms_industrials', label: 'Industrials' },
  { id: 'ms_consumer_defensive', label: 'Everyday goods' }, { id: 'ms_energy', label: 'Energy' }, { id: 'ms_basic_materials', label: 'Materials' }, { id: 'ms_utilities', label: 'Utilities' }, { id: 'ms_real_estate', label: 'Real estate' },
]
export const MARKETS: { id: string; label: string }[] = [
  { id: 'large_cap_stocks', label: 'Largest companies' }, { id: 'most_actives', label: 'Most traded' }, { id: 'day_gainers', label: 'Biggest risers' }, { id: 'day_losers', label: 'Biggest fallers' }, { id: 'growth_technology_stocks', label: 'Growing technology' }, { id: 'undervalued_large_caps', label: 'Large and low-priced' }, { id: 'aggressive_small_caps', label: 'Small companies' }, { id: 'most_shorted_stocks', label: 'Most shorted' }, { id: 'most_actives_etfs', label: 'Most traded funds' },
]
/** A ready-made list of US stocks or funds, with size and today's move. */
export async function marketList(id: string, n: number): Promise<Ticker[]> {
  const sector = SECTORS.find(s => s.id === id)?.label, r = await yahoo(`/api/yahoo/list?id=${id}&count=${n}`), q = r.finance?.result?.[0]?.quotes
  if (!Array.isArray(q)) throw new FeedError('Yahoo Finance did not send this list. Try again in a minute.')
  return q.filter((x: any) => x.symbol && x.regularMarketPrice > 0 && KINDS[x.quoteType ?? 'EQUITY']).map((x: any) => ({ symbol: `STOCK:${x.symbol}`, price: x.regularMarketPrice, chg: x.regularMarketChangePercent ?? 0, vol: x.regularMarketVolume, high: x.regularMarketDayHigh, low: x.regularMarketDayLow, t: (x.regularMarketTime ?? 0) * 1000, name: tidy(x.longName ?? x.shortName), cap: x.marketCap || undefined, sector }))
}
/** The largest companies of every sector together. */
export async function marketMap(n: number): Promise<Ticker[]> {
  const per = Math.min(100, Math.ceil(n * 0.35)), rs = await Promise.allSettled(SECTORS.map(s => marketList(s.id, per)))
  const ok = rs.flatMap(r => (r.status === 'fulfilled' ? r.value : []))
  if (!ok.length) throw (rs.find(r => r.status === 'rejected') as PromiseRejectedResult | undefined)?.reason ?? new FeedError('Yahoo Finance did not send the market list.')
  // Several share classes of one company would count its size twice.
  const seen = new Set<string>()
  return ok.sort((a, b) => (b.cap ?? 0) - (a.cap ?? 0)).filter(x => { const k = x.name || x.symbol; if (seen.has(k)) return false; seen.add(k); return true }).slice(0, n)
}

/* ------------------------------------------------------------ Twelve Data, with the person's own free key */

let tdKey = ''
export const setTwelveKey = (k: string) => { tdKey = k.trim() }
const tdWire = (k: string) => ({ '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '45m': '45min', '1h': '1h', '2h': '2h', '4h': '4h', '1D': '1day', '1W': '1week', '1M': '1month' })[k] ?? k
async function td(path: string) {
  const r = await getJson<any>(`https://api.twelvedata.com${path}`, 'Twelve Data')
  if (r.status === 'error') throw new FeedError(r.code === 429 ? 'Your Twelve Data key has used its free quota for now.' : r.message, r.code === 429 ? 'limit' : 'symbol')
  return r
}
const needKey = () => { if (!tdKey) throw new FeedError('Add your free Twelve Data key in Settings to use this source.', 'setup'); return `&apikey=${encodeURIComponent(tdKey)}` }
export const twelve: Provider = {
  id: 'TD', name: 'Twelve Data', note: 'Stocks, funds and indices with your own free key', intervals: ['1m', '5m', '15m', '30m', '45m', '1h', '2h', '4h', '1D', '1W', '1M'], session: true, every: 120000,
  async history(sym, i, { end, limit }) {
    const k = needKey()
    const r = await td(`/time_series?symbol=${encodeURIComponent(sym)}&interval=${tdWire(i.key)}&outputsize=${Math.min(5000, limit)}&order=ASC&timezone=UTC${end ? `&end_date=${new Date(end - 1000).toISOString().slice(0, 19)}` : ''}${k}`)
    return (r.values ?? []).map((v: any) => ({ t: Date.parse(v.datetime.length > 10 ? `${v.datetime.replace(' ', 'T')}Z` : `${v.datetime}T00:00:00Z`), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +(v.volume ?? 0) })).filter((b: Bar) => !end || b.t < end)
  },
  // The free plan allows eight requests a minute, so updates are spaced out.
  stream(sym, i, from, cb, st, keep) {
    st(true)
    let seen = from
    return loop(async () => {
      try {
        const b = await this.history(sym, i, { limit: Math.min(500, Math.ceil((Date.now() - seen) / i.ms) + 2) })
        st(true)
        for (const x of b) if (x.t >= seen) { cb(x); seen = x.t }
      } catch { st(false) }
      return jitter(60000)
    }, keep, jitter(60000))
  },
  async quotes(syms) {
    if (!tdKey) return []
    const ask = syms.slice(0, 8), r = await td(`/quote?symbol=${ask.map(encodeURIComponent).join(',')}${needKey()}`)
    return (ask.length === 1 ? [r] : Object.values<any>(r)).filter(q => q?.close).map((q): Quote => ({ symbol: `TD:${q.symbol}`, price: +q.close, chg: +q.percent_change, vol: +q.volume, high: +q.high, low: +q.low, t: q.timestamp * 1000, name: q.name }))
  },
  async search(q) { if (!q) return []; const r = await td(`/symbol_search?symbol=${encodeURIComponent(q)}&outputsize=20`); return (r.data ?? []).filter((x: any) => !/currency|crypto|commodity|futures/i.test(x.instrument_type ?? '')).map((x: any) => ({ id: `TD:${x.symbol}`, name: x.instrument_name, kind: x.instrument_type, exchange: x.exchange })) },
}
