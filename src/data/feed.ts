import { aggregate, baseInterval, bucketStart, iv, type Interval } from '../engine/intervals'
import { adjusted } from '../engine/dividends'
import type { Bar, Events } from '../engine/types'
import { learn } from './names'
import { FeedError, jitter, loop, type Known, type Provider, type Quote, type Stop, type SymbolInfo } from './provider'
import { sim } from './sim'
import { twelve, yahooProvider } from './stocks'

export const PROVIDERS: Provider[] = [yahooProvider, twelve, sim]
const byId = new Map(PROVIDERS.map(p => [p.id, p]))

/* ------------------------------------------------------------ symbols and formulas */

const SYM = /^[A-Z]+:[A-Z0-9.^=_&-]+/i
type Tok = { k: 'sym' | 'num' | 'op'; v: string }
/**
 * Split "STOCK:AAPL / STOCK:MSFT * 2" into tokens. Tickers may contain "-" (BRK-B),
 * so a minus sign between two symbols needs spaces around it.
 */
export function tokens(s: string): Tok[] | null {
  const out: Tok[] = []
  let r = s.trim()
  while (r) {
    let m: RegExpExecArray | null
    if ((m = SYM.exec(r))) out.push({ k: 'sym', v: m[0].toUpperCase() })
    else if ((m = /^\d*\.?\d+/.exec(r))) out.push({ k: 'num', v: m[0] })
    else if ((m = /^[-+*/()]/.exec(r))) out.push({ k: 'op', v: m[0] })
    else return null
    r = r.slice(m[0].length).trimStart()
  }
  return out
}
export const isFormula = (s: string) => { const t = tokens(s); return !!t && t.length > 1 }
/** The tickers in what may be a formula without sources. */
export function loose(q: string): string[] { const t = q.trim().toUpperCase(); return t.includes(':') || t === 'S/R' || !/[A-Z^]/.test(t) || !/[/*+(]| - /.test(t) ? [] : t.match(/\^?[A-Z][A-Z0-9.^=-]*/g) ?? [] }
/**
 * “aapl/msft” with the source in front of each ticker, or null if it is no formula of known tickers. Without spaces, a
 * minus sign belongs to the ticker, as in BRK-B.
 */
export function shortFormula(q: string, src: string, known: (id: string) => boolean): string | null {
  const t = q.trim().toUpperCase(), w = loose(q)
  if (!w.length || !w.every(x => known(`${src}:${x}`))) return null
  const s = t.replace(/\^?[A-Z][A-Z0-9.^=-]*/g, x => `${src}:${x}`).replace(/\s*([/*+])\s*/g, ' $1 ')
  return isFormula(s) && parseFormula(s) ? s : null
}
export type Formula = { syms: string[]; f: (v: number[]) => number }
export function parseFormula(s: string): Formula | null {
  const t = tokens(s)
  if (!t || !t.length) return null
  const syms: string[] = []
  let p = 0
  type F = (v: number[]) => number
  const prim = (): F | null => {
    const q = t[p++]
    if (!q) return null
    if (q.k === 'num') { const n = +q.v; return () => n }
    if (q.k === 'sym') { let i = syms.indexOf(q.v); if (i < 0) i = syms.push(q.v) - 1; return v => v[i] }
    if (q.v === '-') { const a = prim(); return a && (v => -a(v)) }
    if (q.v === '(') { const a = sum(); return t[p++]?.v === ')' ? a : null }
    return null
  }
  const level = (next: () => F | null, ops: string) => (): F | null => {
    let a = next()
    while (a && t[p]?.k === 'op' && ops.includes(t[p].v)) {
      const op = t[p++].v, l = a, r = next()
      if (!r) return null
      a = op === '+' ? v => l(v) + r(v) : op === '-' ? v => l(v) - r(v) : op === '*' ? v => l(v) * r(v) : v => l(v) / r(v)
    }
    return a
  }
  const sum: () => F | null = level(level(prim, '*/'), '+-')
  const f = sum()
  return f && p === t.length && syms.length ? { syms, f } : null
}
/** Combine bars that exist in every leg. Highs and lows are approximated field by field. */
export function combine(legs: Bar[][], f: (v: number[]) => number): Bar[] {
  const idx = legs.map(() => 0), out: Bar[] = []
  for (const b of legs[0]) {
    const row = [b]
    for (let k = 1; k < legs.length; k++) {
      const L = legs[k]
      while (idx[k] < L.length && L[idx[k]].t < b.t) idx[k]++
      if (L[idx[k]]?.t === b.t) row.push(L[idx[k]])
    }
    if (row.length < legs.length) continue
    const o = f(row.map(x => x.o)), c = f(row.map(x => x.c)), h = f(row.map(x => x.h)), l = f(row.map(x => x.l))
    if (![o, c, h, l].every(Number.isFinite)) continue
    out.push({ t: b.t, o, c, h: Math.max(o, c, h, l), l: Math.min(o, c, h, l), v: Math.min(...row.map(x => x.v)) })
  }
  return out
}

export const providerOf = (symbol: string): Provider | null => byId.get(symbol.split(':')[0].toUpperCase()) ?? null
export const ticker = (symbol: string) => symbol.slice(symbol.indexOf(':') + 1)
/** Short form for headings: "AAPL", or the formula with its source prefixes removed. */
export const label = (symbol: string) => (isFormula(symbol) ? symbol.replace(/[A-Z]+:/g, '') : ticker(symbol))

/** Time of the newest price known for a symbol, or of the older one in a formula. Undefined for practice data. */
export function asOf(symbol: string): number | undefined {
  const ss = isFormula(symbol) ? parseFormula(symbol)?.syms ?? [] : [symbol], ts = ss.map(s => providerOf(s)?.asOf?.(ticker(s))).filter((t): t is number => !!t)
  return ts.length ? Math.min(...ts) : undefined
}

/** Is everything that happened before `t` known here? If not, a bar that should be over may still change. */
const parts = (symbol: string) => (isFormula(symbol) ? parseFormula(symbol)?.syms ?? [] : [symbol])
export const whole = (symbol: string, t: number): boolean => parts(symbol).every(s => providerOf(s)?.whole?.(ticker(s), t) ?? true)
/** Is this bar the last one of a trading day that is over? False if the source cannot tell. */
export const over = (symbol: string, from: number, to: number): boolean => { const p = parts(symbol); return p.length > 0 && p.every(s => providerOf(s)?.over?.(ticker(s), from, to) ?? false) }
/** Can this symbol be shown at this interval? */
export const available = (symbol: string, key: string) => finest(symbol, [key]) !== undefined
/** The finest of these intervals that the source of a symbol can give. */
export const finest = (symbol: string, keys: string[]): string | undefined => keys.find(k => (isFormula(symbol) ? parseFormula(symbol)?.syms ?? [] : [symbol]).every(s => { const p = providerOf(s); return !!p && !!baseInterval(iv(k), p.intervals) }))

/* ------------------------------------------------------------ shared bar series */

export type Status = 'loading' | 'ready' | 'error'
const PAGE = 1000

export class Series {
  bars: Bar[] = []
  status: Status = 'loading'
  error: FeedError | null = null
  live = false
  /** How fresh these bars are. Null if they are behind, undefined if the source does not tell. */
  known: Known | null | undefined
  /** No older bars exist. */
  done = false
  loadingMore = false
  /** Bumped when history changes, as opposed to the last bar ticking. */
  epoch = 0
  refs = 0
  /** How many watchers, such as alerts, need updates while the page is hidden. */
  awake = 0
  private subs = new Set<(kind: 'tick' | 'history' | 'status') => void>()
  private raw: Bar[] = []
  private base: Interval | null = null
  private stop: Stop | null = null
  private legs: Series[] = []
  private formula: Formula | null = null
  private p: Provider | null = null
  private sym = ''
  private dropped = false
  private wasLive = false
  private again: ReturnType<typeof setTimeout> | undefined
  private tries = 0
  private pause = 0
  constructor(public symbol: string, public interval: Interval) {}

  /** Time of the newest price, also within a week or month that began long ago. */
  get newest(): number | undefined { return this.raw.at(-1)?.t ?? this.bars.at(-1)?.t }
  on(f: (kind: 'tick' | 'history' | 'status') => void): Stop { this.subs.add(f); return () => this.subs.delete(f) }
  private emit(k: 'tick' | 'history' | 'status') { this.subs.forEach(f => f(k)) }
  private fail(e: unknown) {
    this.status = 'error'; this.error = e instanceof FeedError ? e : new FeedError(String((e as Error)?.message ?? e)); this.emit('status')
    // A lost connection comes back by itself. A symbol that does not exist does not. The parts of a formula do this on their own.
    if (this.formula || this.error.kind === 'symbol') return
    const wait = jitter(Math.min(10 * 6e4, 15000 * 2 ** this.tries++))
    const f = () => { if (this.dropped || this.status !== 'error') return; if (typeof document !== 'undefined' && document.hidden && !this.awake) { this.again = setTimeout(f, 5000); return } this.retry() }
    clearTimeout(this.again); this.again = setTimeout(f, wait)
  }

  async start() {
    this.status = 'loading'; this.error = null; this.done = false
    this.emit('status')
    try {
      if (isFormula(this.symbol)) { await this.startFormula(); return }
      const p = providerOf(this.symbol)
      if (!p) throw new FeedError(`Unknown source in "${this.symbol}". Use STOCK: for stocks, as in STOCK:AAPL.`, 'symbol')
      this.p = p
      this.sym = ticker(this.symbol)
      this.base = baseInterval(this.interval, p.intervals)
      if (!this.base) throw new FeedError(`There are no ${this.interval.label} bars here. The shortest for this stock is ${iv(p.intervals[0]).label}, and longer ones have to be a multiple of that.`, 'symbol')
      const ratio = Math.max(1, Math.round(this.interval.ms / this.base.ms))
      let raw = await p.history(this.sym, this.base, { limit: PAGE })
      const known = p.known?.(raw)
      // Custom intervals need several native bars each, so fetch more up front.
      for (let k = 1; k < Math.min(ratio, 6) && raw.length && !this.dropped; k++) { const older = await p.history(this.sym, this.base, { limit: PAGE, end: raw[0].t }).catch(() => []); if (!older.length) break; raw = [...older, ...raw] }
      if (this.dropped) return
      if (!raw.length) throw new FeedError(`No data for ${this.sym} at this interval.`, 'symbol')
      this.raw = raw; this.known = known
      this.rebuild()
      this.status = 'ready'
      this.tries = 0
      this.epoch++
      this.emit('history')
      this.stop = p.stream(this.sym, this.base, raw[raw.length - 1].t, b => this.tick(b), (live, known) => { this.setLive(live); this.fresh(known) }, () => this.awake > 0, () => { if (!this.dropped) this.retry() })
    } catch (e) { if (!this.dropped) this.fail(e) }
  }
  private setLive(live: boolean) {
    if (live === this.live) return
    this.live = live
    // After a dropped connection, refetch the recent bars that were missed.
    if (live && this.wasLive && this.p && this.base) this.p.history(this.sym, this.base, { limit: PAGE }).then(b => { b.forEach(x => this.put(x)); this.rebuild(); this.known = this.p?.known?.(b) ?? this.known; this.epoch++; this.emit('history') }, () => {})
    if (live) this.wasLive = true
    this.emit('status')
  }
  private fresh(k?: Known) {
    const o = this.known
    if (!k || (o && o.w === k.w && o.t === k.t && o.z === k.z)) return
    this.known = k; this.emit('tick')
  }
  /** Time of the newest price in these bars. The list of all stocks may know a newer one already. */
  get asOf(): number | undefined {
    if (!this.formula) return this.known?.t ?? asOf(this.symbol)
    const ts = this.legs.flatMap(l => l.asOf ?? [])
    return ts.length ? Math.min(...ts) : undefined
  }
  /** Do these bars hold everything that happened before `t`? */
  whole(t: number): boolean { return this.formula ? this.legs.every(l => l.whole(t)) : this.known === undefined ? whole(this.symbol, t) : !!this.known && (this.known.t >= t || this.known.z) }
  private put(b: Bar) {
    const r = this.raw, n = r.length
    if (!n || b.t > r[n - 1].t) r.push(b)
    else for (let i = n - 1; i >= 0 && r[i].t >= b.t; i--) if (r[i].t === b.t) { r[i] = b; break }
  }
  private get same() { return this.base!.key === this.interval.key }
  /** The bars without what was paid out: older ones are lowered. It is done on the bars of the source, so that a week or a month with a payment in it is lowered only up to that day. */
  less(div: Events['div']): Bar[] {
    if (!div.length || !this.base) return this.bars
    const m = this.low, last = this.raw[this.raw.length - 1]
    if (m && m.div === div && m.epoch === this.epoch && m.n === this.raw.length && m.last === last) return m.bars
    const a = adjusted(this.raw, div, this.base), bars = this.same ? a : aggregate(a, this.interval, this.p?.session)
    this.low = { div, epoch: this.epoch, n: this.raw.length, last, bars }
    return bars
  }
  private low: { div: Events['div']; epoch: number; n: number; last: Bar; bars: Bar[] } | null = null
  private rebuild() { this.bars = this.same ? this.raw : aggregate(this.raw, this.interval, this.p?.session) }
  private tick(b: Bar) {
    this.put(b)
    if (!this.same) {
      const s = this.bars[this.bars.length - 1]
      if (this.p?.session || !s) this.rebuild()
      else {
        const at = Math.min(bucketStart(b.t, this.interval), s.t)
        let k = this.raw.length - 1
        while (k > 0 && this.raw[k - 1].t >= at) k--
        const tail = aggregate(this.raw.slice(k), this.interval)
        while (this.bars.length && this.bars[this.bars.length - 1].t >= at) this.bars.pop()
        this.bars.push(...tail)
      }
    }
    this.emit('tick')
  }

  private async startFormula() {
    const f = (this.formula = parseFormula(this.symbol))
    if (!f) throw new FeedError('This formula is not valid. Example: STOCK:AAPL / STOCK:MSFT', 'symbol')
    this.legs = f.syms.map(s => getSeries(s, this.interval.key))
    const offs = this.legs.map(l => l.on(k => this.fromLegs(k)))
    this.stop = () => { offs.forEach(o => o()); this.legs.forEach(release) }
    this.fromLegs('history')
  }
  private fromLegs(k: 'tick' | 'history' | 'status') {
    const bad = this.legs.find(l => l.status === 'error')
    if (bad) { this.fail(bad.error); return }
    if (this.legs.some(l => l.status !== 'ready')) return
    this.live = this.legs.every(l => l.live)
    // The symbol whose prices begin last is the one that ends it. Another one may only have been loaded further by another chart.
    this.done = this.legs.some(l => l.done && this.legs.every(m => m.bars[0]?.t <= l.bars[0]?.t))
    const was = this.status
    this.bars = combine(this.legs.map(l => l.bars), this.formula!.f)
    if (!this.bars.length) { this.fail(new FeedError('These symbols have no bars in common at this interval.', 'symbol')); return }
    this.status = 'ready'
    if (k === 'history' || was !== 'ready') { this.epoch++; this.emit('history') } else this.emit(k)
  }

  /** Load older bars. Who asks while they are on their way waits for the same ones. */
  more(): Promise<void> { return (this.older ??= this.back().finally(() => { this.older = null })) }
  private older: Promise<void> | null = null
  private async back(): Promise<void> {
    if (this.done || this.status !== 'ready' || Date.now() < this.pause) return
    this.loadingMore = true
    try {
      if (this.formula) { await Promise.all(this.legs.map(l => l.more())); return }
      const ratio = Math.min(6, Math.max(1, Math.round(this.interval.ms / this.base!.ms)))
      for (let k = 0; k < ratio; k++) {
        const older = (await this.p!.history(this.sym, this.base!, { limit: PAGE, end: this.raw[0].t })).filter(b => b.t < this.raw[0].t)
        if (this.dropped) return
        if (!older.length) { this.done = true; break }
        this.raw = [...older, ...this.raw]
      }
      this.rebuild()
      this.epoch++
      this.emit('history')
    } catch { /* Keep what is loaded. Scrolling back tries again, but not at every redraw. */ this.pause = Date.now() + 10000 } finally { this.loadingMore = false }
  }
  /** Keep updating while the page is hidden, until the returned function is called. */
  hold(): Stop {
    let on = true
    const legs = this.legs.map(l => l.hold())
    this.awake++
    return () => { if (on) { on = false; this.awake--; legs.forEach(f => f()) } }
  }
  /** Load back to a date, or until `max` bars. */
  async until(t: number, max = 50000) { while (!this.done && this.status === 'ready' && this.bars.length < max && this.bars[0].t > t) { const n = this.bars.length; await this.more(); if (this.bars.length === n) break } }
  retry() { for (const l of this.legs) if (l.status === 'error') l.retry(); clearTimeout(this.again); this.stop?.(); this.stop = null; this.raw = []; void this.start() }
  close() { this.dropped = true; clearTimeout(this.again); this.stop?.(); this.stop = null; this.subs.clear() }
}

const pool = new Map<string, Series>()
export function getSeries(symbol: string, interval: string): Series {
  const i = iv(interval), key = `${symbol}|${i.key}`
  let s = pool.get(key)
  if (!s) { s = new Series(symbol, i); pool.set(key, s); void s.start() }
  s.refs++
  return s
}
export function release(s: Series) {
  s.refs--
  // Linger briefly so that switching back and forth does not refetch.
  setTimeout(() => { const key = `${s.symbol}|${s.interval.key}`; if (s.refs <= 0 && pool.get(key) === s) { pool.delete(key); s.close() } }, 20000)
}
/** Ask again at once for everything that failed: the connection is back, or its settings have changed. */
export function retryFailed() { for (const s of pool.values()) if (s.status === 'error' && !isFormula(s.symbol)) s.retry(); for (const d of desks.values()) d.again() }
if (typeof addEventListener !== 'undefined') addEventListener('online', () => setTimeout(retryFailed, 500))
/** One-off history for the screener and multi-timeframe table. Served from an open series when there is one. */
export async function fetchBars(symbol: string, interval: string, limit: number): Promise<Bar[]> {
  const i = iv(interval), open = pool.get(`${symbol}|${i.key}`)
  if (open?.status === 'ready' && open.bars.length >= (limit > 300 ? limit : Math.min(limit, 200))) return open.bars.slice(-limit)
  const f = isFormula(symbol) ? parseFormula(symbol) : null
  if (f) return combine(await Promise.all(f.syms.map(s => fetchBars(s, interval, limit))), f.f)
  const p = providerOf(symbol)
  const b = p && baseInterval(i, p.intervals)
  if (!p || !b) throw new FeedError(`No data for ${symbol}`, 'symbol')
  const raw = await p.history(ticker(symbol), b, { limit: Math.min(limit > 1000 ? 1e5 : 8000, Math.ceil((limit * i.ms) / b.ms)) })
  return (b.key === i.key ? raw : aggregate(raw, i, p.session)).slice(-limit)
}

/** Every daily bar there is, apart from the charts, which only hold the recent ones. */
export const allDays = (symbol: string): Promise<Bar[]> => { const p = isFormula(symbol) ? null : providerOf(symbol); return p ? p.history(ticker(symbol), iv('1D'), { limit: 1e5 }) : Promise.reject(new FeedError(`No data for ${symbol}`, 'symbol')) }

/* ------------------------------------------------------------ dividends and splits */

const paid = new Map<string, { at: number; v: number; p: Promise<Events> }>()
/** Dividends and splits of a stock. Empty for what has none, such as formulas and practice data. They change a few times a year, but after a split the amounts have to be for the same share as the prices, so an answer is kept only until the source has written new ones. */
export async function eventsOf(symbol: string): Promise<Events> {
  const p = isFormula(symbol) ? null : providerOf(symbol)
  if (!p?.events) return { div: [], split: [] }
  const v = (await p.written?.(ticker(symbol))) ?? 0, hit = paid.get(symbol)
  if (hit && hit.v === v && Date.now() - hit.at < 36e5) return hit.p
  const e = p.events(ticker(symbol))
  paid.set(symbol, { at: Date.now(), v, p: e })
  e.catch(() => { if (paid.get(symbol)?.p === e) paid.delete(symbol) })
  return e
}

/* ------------------------------------------------------------ quotes */

const last = new Map<string, Quote>()
export const lastQuote = (s: string) => last.get(s)

/** Everyone who wants quotes, and whether they still want them while the page is hidden. */
const wants = new Map<string, Map<(q: Quote) => void, boolean>>()
const desks = new Map<Provider, { stop: Stop; poke: () => void; /** if the last try failed, try again now */ again: () => void }>()
const legs = new Map<string, { stop: Stop; keep: () => void }>()
const issues = new Map<Provider, FeedError>(), isubs = new Set<() => void>()
const push = (q: Quote) => { last.set(q.symbol, q); learn([q]); wants.get(q.symbol)?.forEach((_, f) => f(q)) }
/** Ask once for the latest prices. A source that fails is noted, so that lists can say why they are empty. */
export async function getQuotes(symbols: string[]): Promise<void> {
  const by = new Map<Provider, string[]>()
  for (const s of symbols) { const p = isFormula(s) ? null : providerOf(s); if (p) by.set(p, [...(by.get(p) ?? []), ticker(s)]) }
  await Promise.all([...by].map(async ([p, ss]) => {
    const was = issues.get(p)
    try { (await p.quotes(ss)).forEach(push); issues.delete(p) } catch (e) { issues.set(p, e instanceof FeedError ? e : new FeedError(String(e))) }
    if (issues.get(p)?.message !== was?.message) isubs.forEach(f => f())
  }))
}
/** Why these symbols have no prices, if their source is failing. */
export const quoteIssue = (symbols: string[]): FeedError | null => { for (const s of symbols) { const p = isFormula(s) ? null : providerOf(s), e = p && issues.get(p); if (e) return e } return null }
export const onQuoteIssue = (f: () => void): Stop => { isubs.add(f); return () => isubs.delete(f) }
/** One shared poller for each source, however many lists and charts ask. */
function desk(p: Provider) {
  const mine = (all: boolean) => [...wants].filter(([s, m]) => !isFormula(s) && providerOf(s) === p && (all || [...m.values()].some(Boolean))).map(([s]) => s)
  let t: ReturnType<typeof setTimeout> | undefined
  const stop = loop(async () => { const hidden = typeof document !== 'undefined' && document.hidden; await getQuotes(mine(!hidden)); return p.every }, () => mine(false).length > 0, 50)
  desks.set(p, { stop: () => { clearTimeout(t); stop() }, poke: () => { clearTimeout(t); t = setTimeout(() => { const fresh = mine(true).filter(s => !last.has(s)); if (fresh.length) void getQuotes(fresh) }, 60) }, again: () => { if (issues.has(p)) void getQuotes(mine(true)) } })
}
/** Latest price for many symbols. `keep` carries on while the page is hidden, for orders that wait for a price. */
export function watchQuotes(symbols: string[], cb: (q: Quote) => void, keep = false): Stop {
  const used = new Set<Provider>()
  for (const s of symbols) {
    const g = wants.get(s) ?? new Map<(q: Quote) => void, boolean>(), known = last.get(s)
    g.set(cb, keep)
    wants.set(s, g)
    if (known) cb(known)
    if (isFormula(s)) {
      const old = legs.get(s)
      if (old) { if (keep) old.keep(); continue }
      const sr = getSeries(s, '1D'), f = () => { const e = sr.bars.at(-1), a = sr.bars.at(-2); if (e) push({ symbol: s, price: e.c, chg: a ? (e.c / a.c - 1) * 100 : 0, t: e.t }) }, off = sr.on(f)
      f()
      let hold: Stop | null = null
      const leg = { stop: () => { off(); hold?.(); release(sr) }, keep: () => { hold ??= sr.hold() } }
      if (keep) leg.keep()
      legs.set(s, leg)
    } else { const p = providerOf(s); if (p) used.add(p) }
  }
  for (const p of used) { const d = desks.get(p); if (d) d.poke(); else desk(p) }
  return () => {
    for (const s of symbols) { const g = wants.get(s); g?.delete(cb); if (g && !g.size) { wants.delete(s); legs.get(s)?.stop(); legs.delete(s) } }
    for (const [p, d] of desks) if (![...wants.keys()].some(s => !isFormula(s) && providerOf(s) === p)) { d.stop(); desks.delete(p) }
  }
}

export async function searchSymbols(q: string, only?: string): Promise<{ results: SymbolInfo[]; failed: { name: string; error: FeedError }[] }> {
  // Practice companies are invented, so they only show when asked for. Twelve Data needs the person's own key.
  const ps = PROVIDERS.filter(p => (only ? p.id === only : p.id === 'STOCK'))
  const rs = await Promise.allSettled(ps.map(p => p.search(q)))
  const results: SymbolInfo[] = [], failed: { name: string; error: FeedError }[] = []
  rs.forEach((r, k) => { if (r.status === 'fulfilled') results.push(...r.value); else failed.push({ name: ps[k].name, error: r.reason instanceof FeedError ? r.reason : new FeedError(String(r.reason)) }) })
  learn(results)
  return { results, failed }
}
export type { Quote, Ticker, SymbolInfo } from './provider'
export { FeedError }
