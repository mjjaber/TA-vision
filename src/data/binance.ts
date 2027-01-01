import type { Bar } from '../engine/types'
import { getJson, Hub, type Provider, type Quote, type SymbolInfo, type Ticker } from './provider'

type K = [number, string, string, string, string, string, number, string, number, string, string, string]
const bar = (k: K): Bar => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], b: +k[9] })
const wire = (key: string) => (/[DW]$/.test(key) ? key.toLowerCase() : key)

function make(o: { id: string; name: string; note: string; rest: string[]; ws: string[]; prefix: string; intervals: string[]; suffix: string; max: number; kind: string }): Provider {
  let n = 1
  const hub = new Hub({
    urls: o.ws,
    encode: (ks, on) => [JSON.stringify({ method: on ? 'SUBSCRIBE' : 'UNSUBSCRIBE', params: ks, id: n++ })],
    route: m => (m.stream ? m.stream : m.e === 'kline' ? `${m.s.toLowerCase()}@kline_${m.k.i}` : m.e === '24hrMiniTicker' ? `${m.s.toLowerCase()}@miniTicker` : m.e === 'aggTrade' ? `${m.s.toLowerCase()}@aggTrade` : m.e === 'depthUpdate' && m.b ? `${m.s.toLowerCase()}@depth20@100ms` : null),
  })
  const raw = (s: string) => (o.suffix && s.endsWith(o.suffix) ? s.slice(0, -o.suffix.length) : s)
  const q = (m: any): Quote => ({ symbol: `${o.id}:${m.s}${o.suffix}`, price: +m.c, chg: +m.o ? (+m.c / +m.o - 1) * 100 : 0, vol: +m.q, high: +m.h, low: +m.l, t: m.E })
  let list: Promise<SymbolInfo[]> | null = null
  const symbols = () => (list ??= getJson<{ symbols: any[] }>(o.rest, `${o.prefix}/exchangeInfo${o.suffix ? '' : '?permissions=SPOT&showPermissionSets=false&symbolStatus=TRADING'}`, o.name)
    .then(r => r.symbols.filter(s => s.status === 'TRADING').map((s): SymbolInfo => ({ id: `${o.id}:${s.symbol}${o.suffix}`, name: `${s.baseAsset} / ${s.quoteAsset}${o.suffix ? ' perpetual' : ''}`, kind: o.kind, exchange: o.name })))
    .catch(e => { list = null; throw e }))
  return {
    id: o.id, name: o.name, note: o.note, intervals: o.intervals,
    async history(sym, i, { end, limit }) {
      const ks = await getJson<K[]>(o.rest, `${o.prefix}/klines?symbol=${encodeURIComponent(raw(sym))}&interval=${wire(i.key)}&limit=${Math.min(o.max, limit)}${end ? `&endTime=${end - 1}` : ''}`, o.name)
      return ks.map(bar)
    },
    stream: (sym, i, cb, st) => hub.on(`${raw(sym).toLowerCase()}@kline_${wire(i.key)}`, m => { const k = (m.data ?? m).k; cb({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, b: +k.V }) }, st),
    quotes(syms, cb) { const offs = syms.map(s => hub.on(`${raw(s).toLowerCase()}@miniTicker`, m => cb(q(m.data ?? m)))); return () => offs.forEach(f => f()) },
    async search(text) {
      const t = text.replace(/[\s/:-]/g, '').toUpperCase()
      const rank = (s: SymbolInfo) => { const k = s.id.split(':')[1]; return (k === t || k === `${t}USDT` || k === `${t}USDT.P` ? 0 : k.startsWith(t) ? 1 : 2) + (/USDT(\.P)?$/.test(k) ? 0 : 0.5) + k.length / 100 }
      return (await symbols()).filter(s => s.id.split(':')[1].includes(t)).sort((a, b) => rank(a) - rank(b)).slice(0, 30)
    },
    async tickers() {
      const r = await getJson<any[]>(o.rest, `${o.prefix}/ticker/24hr`, o.name)
      return r.filter(x => +x.count > 0).map((x): Ticker => ({ symbol: `${o.id}:${x.symbol}${o.suffix}`, price: +x.lastPrice, chg: +x.priceChangePercent, vol: +x.quoteVolume, quoteVol: +x.quoteVolume, high: +x.highPrice, low: +x.lowPrice, t: x.closeTime }))
    },
    depth: (sym, cb) => hub.on(`${raw(sym).toLowerCase()}@depth20@100ms`, m => { const d = m.data ?? m, f = (a: string[][]) => a.map(([p, v]) => [+p, +v] as [number, number]); cb({ bids: f(d.bids ?? d.b), asks: f(d.asks ?? d.a) }) }),
    tape: (sym, cb) => hub.on(`${raw(sym).toLowerCase()}@aggTrade`, m => { const d = m.data ?? m; cb({ t: d.T, p: +d.p, q: +d.q, buy: !d.m }) }),
  }
}

export const binance = make({
  // Partial-depth messages carry no symbol on a raw socket, so the combined endpoint is used.
  id: 'BINANCE', name: 'Binance', note: 'Crypto spot, real time, down to 1 second', rest: ['https://data-api.binance.vision', 'https://api.binance.com'], ws: ['wss://data-stream.binance.vision/stream', 'wss://stream.binance.com:9443/stream'],
  prefix: '/api/v3', intervals: ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1D', '3D', '1W', '1M'], suffix: '', max: 1000, kind: 'Crypto',
})
export const binanceFutures = make({
  id: 'BINANCEF', name: 'Binance Futures', note: 'Crypto perpetuals, real time', rest: ['https://fapi.binance.com'], ws: ['wss://fstream.binance.com/stream'],
  prefix: '/fapi/v1', intervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1D', '3D', '1W', '1M'], suffix: '.P', max: 1000, kind: 'Perpetual',
})
