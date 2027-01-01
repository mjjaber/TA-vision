import type { Bar, Events } from '../engine/types'
import type { Interval } from '../engine/intervals'

export interface SymbolInfo { id: string; name: string; kind: string; exchange: string; /** found under another name people use */ alias?: boolean }
export interface Quote { symbol: string; price: number; /** percent since the previous close */ chg: number; /** units traded in the current session */ vol?: number; high?: number; low?: number; t: number; name?: string }
/** One row of a market list. */
export interface Ticker extends Quote { cap?: number; sector?: string }
export type Stop = () => void

/** How fresh bars are: the newest price, whether the trading day is over, and when they were written. */
export interface Known { t: number; z: boolean; w: number }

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
  /** Bars from time `from` on, as they form. `keep` tells whether to carry on while the page is hidden. `redo` says that the past has changed, as after a share split, and has to be loaded again. */
  stream(sym: string, i: Interval, from: number, onBar: (b: Bar) => void, onState: (live: boolean, known?: Known) => void, keep: () => boolean, redo?: () => void): Stop
  /** One answer per known symbol. Symbols without a price are left out. */
  quotes(syms: string[]): Promise<Quote[]>
  /** How often to ask for quotes again, in milliseconds. */
  every: number
  search(q: string): Promise<SymbolInfo[]>
  /** Dividends and share splits, oldest first. Without this, the source does not know them. */
  events?(sym: string): Promise<Events>
  /** When the source last wrote something about it. Another answer means that what was kept is out of date. */
  written?(sym: string): Promise<number>
  /** Time of the newest price known for a symbol. Prices can be minutes or hours older than the clock. */
  asOf?(sym: string): number | undefined
  /** Is everything that happened before `t` known? Without this, prices count as up to date. */
  whole?(sym: string, t: number): boolean
  /** How fresh the bars are that `history` gave. Null if they are behind. Without this, the source does not tell. */
  known?(bars: Bar[]): Known | null | undefined
  /** Is the trading day over that the bar between these two times belongs to? */
  over?(sym: string, from: number, to: number): boolean
}

export class FeedError extends Error {
  constructor(msg: string, public kind: 'network' | 'symbol' | 'limit' | 'setup' = 'network') { super(msg) }
}

/** Fetch JSON with a timeout. */
export async function getJson<T>(url: string, name: string): Promise<T> {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 15000)
  try {
    const r = await fetch(url, { signal: ac.signal })
    if (r.status === 429) throw new FeedError(`${name} is limiting requests. Wait a minute and try again.`, 'limit')
    if (r.status === 400 || r.status === 404) {
      const body = await r.json().catch(() => null)
      // An answer that is not JSON comes from a web server that has no such address, not from the price source.
      if (!body) throw new FeedError(`${name} is not connected.`, 'setup')
      throw new FeedError(body.message ?? body.error ?? `${name} does not know this symbol.`, 'symbol')
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return (await r.json().catch(() => { throw new FeedError(`${name} is not connected.`, 'setup') })) as T
  } catch (e) {
    throw e instanceof FeedError ? e : new FeedError(`Cannot reach ${name}. Check your connection, then try again.`)
  } finally { clearTimeout(tm) }
}

/**
 * Run `f` again and again. It returns how long to wait, in milliseconds. While the page is hidden it pauses, unless
 * `keep` says otherwise, and catches up as soon as the page is shown again.
 */
export function loop(f: () => number | Promise<number>, keep: () => boolean = () => false, first = 0): Stop {
  let t: ReturnType<typeof setTimeout> | undefined, off = false, busy = false, due = Date.now() + first
  const doc = typeof document === 'undefined' ? null : document
  const run = async () => {
    clearTimeout(t)
    if (off || busy) return
    if (Date.now() < due - 5) { t = setTimeout(run, due - Date.now()); return }
    if (doc?.hidden && !keep()) { t = setTimeout(run, 5000); return }
    busy = true
    let ms = 30000
    try { ms = await f() } finally { busy = false; due = Date.now() + ms; if (!off) t = setTimeout(run, ms) }
  }
  const seen = () => { if (!doc!.hidden) void run() }
  doc?.addEventListener('visibilitychange', seen)
  void run()
  return () => { off = true; clearTimeout(t); doc?.removeEventListener('visibilitychange', seen) }
}
/** Small random spread so that many watchers do not fire together. */
export const jitter = (ms: number) => ms * (0.9 + Math.random() * 0.2)
