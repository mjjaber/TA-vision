/**
 * Prices as files beside the site, for hosting that can only hold files. A scheduled job collects them from Yahoo
 * Finance (see tools/collect.ts). This side reads them. Both use the same format, defined here.
 */
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'
import { mendBars } from '../engine/mend'
import type { Market } from '../engine/study'
import type { Bar, Events } from '../engine/types'
import { plain, starts, core } from './names'
import { type Known, FeedError, jitter, loop, type Provider, type Quote, type SymbolInfo, type Ticker } from './provider'

/* ------------------------------------------------------------ format */

/** One line of data/index.json. Times are in milliseconds. */
export interface Row { s: string; n: string; /** Stock, Fund or Index */ k: string; /** sector */ c?: string; /** market value */ m?: number; p: number; /** percent since the previous close */ g: number; v?: number; h?: number; l?: number; /** last trade */ t: number; /** the session is over, so the newest bar is final */ z?: 1; /** history last collected in full */ f: number; /** these files were written at this time */ w?: number; /** edition of the format and of the way prices are read */ e?: number; /** last seen in the list of its sector, if it is missing there now */ u?: number }
export interface Index { at: number; rows: Row[] }
/** Which file holds which bars. Long daily histories are split, because most charts only need the recent part. */
export const FILES = { '5m': 'm', '1h': 'h', '1D': 'd', old: 'y', events: 'e' } as const
export type Part = keyof typeof FILES
export const RECENT = 800
export const fileOf = (sym: string, part: Part) => `${FILES[part]}/${sym.replace(/[^A-Z0-9.-]/g, c => `_${c.charCodeAt(0).toString(16)}`)}.bin`

const decimals = (bars: Bar[]) => { let d = 0; for (const b of bars) for (const x of [b.o, b.h, b.l, b.c]) while (d < 8 && Math.abs(x * 10 ** d - Math.round(x * 10 ** d)) > 1e-4) d++; return d }
/** Bars as whole numbers, each stored as its difference from the one before, then compressed. `w` is the time of writing. */
export function pack(bars: Bar[], w?: number): Uint8Array {
  const d = decimals(bars), k = 10 ** d, t: number[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = []
  let pt = 0, pc = 0
  for (const b of bars) {
    const s = Math.round(b.t / 1000), O = Math.round(b.o * k), C = Math.round(b.c * k)
    t.push(s - pt); o.push(O - pc); c.push(C - O); h.push(Math.round(b.h * k) - Math.max(O, C)); l.push(Math.min(O, C) - Math.round(b.l * k)); v.push(Math.round(b.v))
    pt = s; pc = C
  }
  return deflateSync(strToU8(JSON.stringify({ d, t, o, h, l, c, v, w })), { level: 9 })
}
export const packEvents = (e: Events): Uint8Array => deflateSync(strToU8(JSON.stringify(e)), { level: 9 })
export const unpackEvents = (data: Uint8Array): Events => JSON.parse(strFromU8(inflateSync(data)))
export const unpack = (data: Uint8Array): Bar[] => open(data).bars
function open(data: Uint8Array): { bars: Bar[]; w?: number } {
  const x = JSON.parse(strFromU8(inflateSync(data))) as Record<'t' | 'o' | 'h' | 'l' | 'c' | 'v', number[]> & { d: number; w?: number }, k = 10 ** x.d
  let s = 0, pc = 0
  const bars = x.t.map((dt, i) => { s += dt; const O = pc + x.o[i], C = O + x.c[i]; pc = C; return { t: s * 1000, o: O / k, h: (Math.max(O, C) + x.h[i]) / k, l: (Math.min(O, C) - x.l[i]) / k, c: C / k, v: x.v[i] } })
  return { bars, w: x.w }
}

/* ------------------------------------------------------------ reading */

const REFRESH = 5 * 6e4
let base = ''
/** Where the files are. Empty means the folder of this page. */
export const setFiles = (u: string) => { base = u; got = null; asking = null; study = null; kept.clear(); late.clear() }
const at = (f: string) => base + (base ? '' : new URL('data/', location.href).href) + f

/** An answer that says no is not a problem of the visitor's connection. */
const failed = (what: string, e: unknown) => new FeedError(/^HTTP /.test((e as Error)?.message) ? `${what} did not load (${(e as Error).message}). Please try again in a few minutes.` : `${what} did not load. Check your internet connection, then try again.`)

interface Got { index: Index; by: Map<string, Row>; when: number }
let got: Got | null = null, asking: Promise<Got> | null = null
/** The list of everything collected. Asked for again after a few minutes; until a new one arrives the last one counts. */
async function index(): Promise<Got> {
  if (got && Date.now() - got.when < REFRESH * 0.8) return got
  asking ??= (async (): Promise<Got> => {
    try {
      const r = await fetch(at('index.json'), { cache: 'no-cache', signal: AbortSignal.timeout(20000) })
      if (r.status === 404) throw new FeedError('The first prices for this site are still being collected. Please look again in a few minutes.')
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const x = (await r.json()) as Index
      return (got = { index: x, by: new Map(x.rows.map(q => [q.s, q])), when: Date.now() })
    } catch (e) {
      if (got) return got
      throw e instanceof FeedError ? e : failed('The prices of this site', e)
    } finally { asking = null }
  })()
  return asking
}
async function row(sym: string) {
  const x = await index(), q = x.by.get(sym)
  if (!q) throw new FeedError(`${sym} is not one of the ${x.by.size} stocks, funds and indices that this site collects.`, 'symbol')
  return q
}
interface File { bars: Bar[]; /** older than the list says. It is asked for again at the next round. */ late: boolean }
const kept = new Map<string, Promise<File>>(), late = new Set<string>(), stamp = (q: Row) => q.w ?? q.t
/**
 * One file of bars. Its address changes each time it is written. Pages ignores that part of the address, so for a moment it
 * can still send the file before: that one is used, but not remembered as the new one.
 */
function file(q: Row, part: Part): Promise<File> {
  const u = `${at(fileOf(q.s, part))}?t=${Math.round(stamp(q) / 1000)}`, hit = kept.get(u)
  if (hit) return hit
  const p = fetch(u, { signal: AbortSignal.timeout(20000), ...(late.has(u) ? { cache: 'reload' as const } : {}) }).then(async (r): Promise<File> => {
    if (r.status === 404) return { bars: [], late: false }
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const x = open(new Uint8Array(await r.arrayBuffer())), old = !!q.w && (x.w ?? 0) < q.w
    if (old) { late.add(u); kept.delete(u) } else late.delete(u)
    return { bars: x.bars, late: old }
  }).catch(e => { kept.delete(u); throw e instanceof FeedError ? e : failed('This chart', e) })
  kept.set(u, p)
  if (kept.size > 40) kept.delete(kept.keys().next().value!)
  return p
}
const knows = (q: Row): Known => ({ t: q.t, z: !!q.z, w: stamp(q) }), given = new WeakMap<Bar[], Known | null>()
const bars = async (q: Row, part: Part) => (await file(q, part)).bars
/** Has the past changed, as after a share split? Small corrections do not count. */
const moved = (was: Bar[], now: Bar[]) => { const by = new Map(now.slice(-400).map(b => [b.t, b.c])); return was.slice(-20, -1).some(b => { const c = by.get(b.t); return c !== undefined && Math.abs(c / b.c - 1) > 0.02 }) }
let study: { u: string; p: Promise<Market> } | null = null
/** Names people use that are not the official ones. */
const ALSO: Record<string, string[]> = {
  '^GSPC': ['S&P', 'S&P 500', 'SPX', 'SP500', 'MARKET', 'STOCK MARKET'], '^IXIC': ['NASDAQ'], '^NDX': ['NASDAQ 100'], '^DJI': ['DOW', 'DOW JONES'], '^RUT': ['RUSSELL', 'RUSSELL 2000'], '^VIX': ['VIX', 'FEAR INDEX'], '^TNX': ['TREASURY YIELD', 'INTEREST RATE'],
  GOOGL: ['GOOGLE', 'YOUTUBE'], META: ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP'], GLD: ['GOLD'], SLV: ['SILVER'], USO: ['OIL'], TLT: ['BONDS', 'TREASURY BONDS'], QQQ: ['NASDAQ 100 ETF'], KO: ['COKE'], PEP: ['PEPSI'], C: ['CITI', 'CITIBANK'], GE: ['GENERAL ELECTRIC'], TSM: ['TSMC'], MSTR: ['MICROSTRATEGY'], PG: ['P&G'], JNJ: ['J&J'], SCHW: ['SCHWAB'], BAC: ['BOFA'], UPS: ['UNITED PARCEL'], 'BRK-B': ['BERKSHIRE'], HON: ['HONEYWELL'], DIS: ['DISNEY'], MCD: ['MCDONALDS'], PRU: ['PRUDENTIAL'],
}
const quote = (q: Row): Ticker => ({ symbol: `STOCK:${q.s}`, name: q.n, price: q.p, chg: q.g, vol: q.v, high: q.h, low: q.l, t: q.t, cap: q.m, sector: q.c })

export const collected: Omit<Provider, 'id' | 'name'> & { list(id: string, n: number): Promise<Ticker[]>; map(n: number): Promise<Ticker[]>; everything(): Promise<Ticker[]>; market(): Promise<Market> } = {
  note: 'The largest companies in the US, and the main funds and indices. Prices are collected about once an hour while the US market is open',
  intervals: ['5m', '1h', '1D'], session: true, every: REFRESH,
  async history(sym, i, { end = Infinity, limit }) {
    const q = await row(sym), f = await file(q, i.key as Part), now = f.bars, last = (b: Bar[]) => { const r = mendBars(sym, b).filter(x => x.t < end).slice(-limit); given.set(r, f.late ? null : knows(q)); return r }
    if (i.key !== '1D' || now.filter(b => b.t < end).length >= limit) return last(now)
    return last([...(await bars(q, 'old')).filter(b => b.t < (now[0]?.t ?? Infinity)), ...now])
  },
  stream(sym, i, from, cb, st, keep, redo) {
    st(true)
    const part = i.key as Part, first = got?.by.get(sym)
    // The chart may have got the file before, so the first round looks again. That costs nothing when it had the right one.
    let seen = from, t = 0, was = first && kept.has(`${at(fileOf(sym, part))}?t=${Math.round(stamp(first) / 1000)}`) ? file(first, part) : null
    return loop(async () => {
      try {
        const q = await row(sym)
        if (stamp(q) > t) {
          const x = await file(q, part), old = await was?.catch(() => null)
          if (redo && old && moved(old.bars, x.bars)) { redo(); return jitter(REFRESH) }
          if (x !== old) for (const b of x.bars) if (b.t >= seen) { cb(b); seen = b.t }
          if (!x.late) { t = stamp(q); was = Promise.resolve(x) }
        }
        // The list can be newer than the bars, and two sizes of bars do not arrive together.
        st(true, stamp(q) <= t ? knows(q) : undefined)
      } catch { st(false) }
      return jitter(REFRESH)
    }, keep, jitter(REFRESH))
  },
  written: async sym => stamp(await row(sym)),
  async events(sym) {
    const q = await row(sym), r = await fetch(`${at(fileOf(sym, 'events'))}?t=${Math.round(stamp(q) / 1000)}`, { signal: AbortSignal.timeout(20000) }).catch(e => { throw failed('The dividends', e) })
    if (!r.ok) throw r.status === 404 ? new FeedError('Dividends and splits of this stock are not collected yet.', 'symbol') : failed('The dividends', new Error(`HTTP ${r.status}`))
    return unpackEvents(new Uint8Array(await r.arrayBuffer()))
  },
  async quotes(syms) { const { by } = await index(); return syms.flatMap((s): Quote[] => { const q = by.get(s); return q ? [quote(q)] : [] }) },
  asOf: sym => got?.by.get(sym)?.t,
  known: b => given.get(b),
  whole: (sym, t) => { const q = got?.by.get(sym); return !!q && (q.t >= t || !!q.z) },
  // The closing auction can come a little after the last bar. On London's half days the index is stamped four hours later.
  over: (sym, from, to) => { const q = got?.by.get(sym); return !!q?.z && q.t >= from && q.t < to + (q.k === 'Index' ? 5 : 1) * 36e5 },
  async search(text) {
    const q = text.trim().toUpperCase(), w = plain(text), ws = w.split(' '), { index: x } = await index()
    if (!q) return []
    const score = (r: Row) => {
      const s = r.s.replace('^', ''), full = plain(r.n), also = ALSO[r.s]
      if (r.s === q || s === q || s === q.replace(/[. ](?=[A-Z]$)/, '-')) return 8
      if (!w) return 0
      if (also?.includes(w)) return 7.5
      const short = core(r.n)
      const k = Math.max(...[full, short, ...(also ?? [])].map(n => { const k = starts(n, w); return k && k === n.split(' ').length ? 7 : k ? 5 : n.startsWith(w) ? 4 : n.includes(` ${w}`) ? 3 : ws.length > 1 && ws.every(y => n.split(' ').some(v => v.startsWith(y))) ? 2 : n.includes(w) ? 1 : 0 }))
      return Math.max(k, s.startsWith(q) ? 6 : 0)
    }
    return x.rows.map(r => ({ r, k: score(r) })).filter(z => z.k).sort((a, b) => b.k - a.k || (b.r.m ?? 0) - (a.r.m ?? 0)).slice(0, 20).map(({ r }): SymbolInfo => ({ id: `STOCK:${r.s}`, name: r.n, kind: r.k, exchange: r.c ?? '', ...(ALSO[r.s]?.includes(w) ? { alias: true } : {}) }))
  },
  async list(id, n) {
    const rows = (await index()).index.rows, stocks = rows.filter(r => r.k === 'Stock'), down = (f: (r: Row) => number) => (a: Row, b: Row) => f(b) - f(a)
    const pick = id === 'most_actives' ? stocks.sort(down(r => r.v ?? 0)) : id === 'day_gainers' ? stocks.filter(r => r.g > 0).sort(down(r => r.g)) : id === 'day_losers' ? stocks.filter(r => r.g < 0).sort(down(r => -r.g))
      : id === 'most_actives_etfs' ? rows.filter(r => r.k === 'Fund').sort(down(r => r.v ?? 0)) : stocks.filter(r => id === 'large_cap_stocks' || r.c === id).sort(down(r => r.m ?? 0))
    return pick.slice(0, n).map(quote)
  },
  async everything() { return (await index()).index.rows.map(quote) },
  async market() {
    const { index: x } = await index(), u = `${at('market.json')}?t=${x.at}`
    if (study?.u !== u) { const p = fetch(u, { signal: AbortSignal.timeout(20000), ...(late.has(u) ? { cache: 'reload' as const } : {}) }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<Market> }); study = { u, p }; const drop = () => { if (study?.p === p) study = null }; p.then(m => { if (m.at < x.at) { late.add(u); drop() } }, drop) }
    const m = await study.p.catch(e => { throw failed('The market study', e) })
    // The page is newer than the published study, which the next collection replaces.
    if (m.v !== 2) { study = null; throw new FeedError('The market study is being updated. Please look again in a few minutes.') }
    return m
  },
  async map(n) { return (await index()).index.rows.filter(r => r.m && r.c).sort((a, b) => b.m! - a.m!).slice(0, n).map(quote) },
}
