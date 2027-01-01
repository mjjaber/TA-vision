import type { Bar } from '../engine/types'
import type { Interval } from '../engine/intervals'

export interface SymbolInfo { id: string; name: string; kind: string; exchange: string }
export interface Quote { symbol: string; price: number; /** percent over 24h or since the previous close */ chg: number; vol?: number; high?: number; low?: number; t: number }
export interface Ticker extends Quote { quoteVol: number }
export interface Depth { bids: [number, number][]; asks: [number, number][] }
export interface Tape { t: number; p: number; q: number; buy: boolean }
export type Stop = () => void

export interface Provider {
  id: string
  name: string
  /** One line on coverage and freshness, shown in the symbol search. */
  note: string
  intervals: string[]
  /** Trades in sessions, so intraday bars restart at each day's open. */
  session?: boolean
  /** Bars strictly older than `end`, oldest first. An empty result means no more history. */
  history(sym: string, i: Interval, o: { end?: number; limit: number }): Promise<Bar[]>
  stream(sym: string, i: Interval, onBar: (b: Bar) => void, onState: (live: boolean) => void): Stop
  quotes(syms: string[], cb: (q: Quote) => void): Stop
  search(q: string): Promise<SymbolInfo[]>
  tickers?(): Promise<Ticker[]>
  depth?(sym: string, cb: (d: Depth) => void): Stop
  tape?(sym: string, cb: (t: Tape) => void): Stop
}

export class FeedError extends Error {
  constructor(msg: string, public kind: 'network' | 'symbol' | 'limit' | 'setup' = 'network') { super(msg) }
}

/** Fetch JSON with a timeout, trying each base URL in turn when the network itself fails. */
export async function getJson<T>(bases: string[], path: string, name: string): Promise<T> {
  let last: unknown
  for (const b of bases) {
    const ac = new AbortController()
    const tm = setTimeout(() => ac.abort(), 15000)
    try {
      const r = await fetch(b + path, { signal: ac.signal })
      if (r.status === 429 || r.status === 418) throw new FeedError(`${name} is limiting requests. Wait a minute and try again.`, 'limit')
      if (r.status === 400 || r.status === 404) {
        const body = await r.json().catch(() => null)
        throw new FeedError(body?.msg ?? body?.message ?? body?.error ?? `${name} does not know this symbol.`, 'symbol')
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return (await r.json()) as T
    } catch (e) {
      if (e instanceof FeedError) throw e
      last = e
    } finally { clearTimeout(tm) }
  }
  void last
  throw new FeedError(`Cannot reach ${name}. It may be blocked on this network or in this country.`)
}

/**
 * One shared socket per venue. Keeps a set of wanted streams, resubscribes after reconnecting,
 * and batches changes so that opening 16 charts sends one message.
 */
export class Hub {
  private ws: WebSocket | null = null
  private want = new Map<string, Set<(m: any) => void>>()
  private states = new Set<(live: boolean) => void>()
  private sent = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private retry = 0
  private url = 0
  private idle: ReturnType<typeof setTimeout> | null = null
  live = false
  constructor(private o: { urls: string[]; encode: (keys: string[], on: boolean) => string[]; route: (m: any) => string | string[] | null }) {}

  on(key: string, cb: (m: any) => void, onState?: (live: boolean) => void): Stop {
    let s = this.want.get(key)
    if (!s) { s = new Set(); this.want.set(key, s) }
    s.add(cb)
    if (onState) { this.states.add(onState); onState(this.live) }
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    this.sync()
    return () => {
      const q = this.want.get(key)
      q?.delete(cb)
      if (q && !q.size) this.want.delete(key)
      if (onState) this.states.delete(onState)
      this.sync()
      if (!this.want.size) this.idle = setTimeout(() => { if (!this.want.size) this.ws?.close() }, 5000)
    }
  }
  private sync() {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.ws) { if (this.want.size) this.open(); return }
      if (this.ws.readyState !== 1) return
      const add = [...this.want.keys()].filter(k => !this.sent.has(k)), del = [...this.sent].filter(k => !this.want.has(k))
      for (const [ks, on] of [[del, false], [add, true]] as const) for (let i = 0; i < ks.length; i += 150) for (const m of this.o.encode(ks.slice(i, i + 150), on)) this.ws.send(m)
      add.forEach(k => this.sent.add(k))
      del.forEach(k => this.sent.delete(k))
    }, 60)
  }
  private set(live: boolean) { if (live !== this.live) { this.live = live; this.states.forEach(f => f(live)) } }
  private open() {
    let ws: WebSocket
    try { ws = new WebSocket(this.o.urls[this.url % this.o.urls.length]) } catch { this.again(); return }
    this.ws = ws
    ws.onopen = () => { this.retry = 0; this.sent.clear(); this.set(true); this.sync() }
    ws.onmessage = e => {
      let m: any
      try { m = JSON.parse(e.data as string) } catch { return }
      const k = this.o.route(m)
      if (k === null) return
      for (const key of Array.isArray(k) ? k : [k]) this.want.get(key)?.forEach(f => f(m))
    }
    ws.onclose = () => { if (this.ws !== ws) return; this.ws = null; this.sent.clear(); this.set(false); this.again() }
    ws.onerror = () => ws.close()
  }
  private again() {
    if (!this.want.size) return
    if (this.retry > 1) this.url++
    setTimeout(() => { if (!this.ws && this.want.size) this.open() }, Math.min(30000, 800 * 2 ** this.retry++))
  }
}

/** Call `f` now and every `ms` while the page is visible. */
export function poll(f: () => void, ms: number): Stop {
  f()
  const t = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) f() }, ms)
  return () => clearInterval(t)
}
/** Small random spread so that many watchers do not fire together. */
export const jitter = (ms: number) => ms * (0.9 + Math.random() * 0.2)
