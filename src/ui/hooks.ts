import { useEffect, useReducer, useState, useSyncExternalStore } from 'react'
import { asOf, lastQuote, onQuoteIssue, quoteIssue, watchQuotes, type FeedError, type Quote } from '../data/feed'
import { nameOf, onNames } from '../data/names'
import { hourly } from '../data/stocks'
import { onRuntimes, runtimes, type CellRuntime } from '../state/runtime'
import { activeCell, useStore } from '../state/store'

/** The active chart's live data. Re-renders at most every `ms`. */
export function useActive(ms = 500): CellRuntime | null {
  const id = useStore(s => activeCell(s).id), [, bump] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    let off = () => {}, t: ReturnType<typeof setTimeout> | null = null, seen: CellRuntime | undefined
    const tick = () => { t ??= setTimeout(() => { t = null; bump() }, ms) }
    const wire = () => { const r = runtimes.get(id); if (r === seen) return; seen = r; off(); off = r ? r.on(tick) : () => {}; bump() }
    wire()
    const o2 = onRuntimes(wire)
    return () => { off(); o2(); if (t) clearTimeout(t) }
  }, [id, ms])
  return runtimes.get(id) ?? null
}
/** Latest quotes for a list of symbols. */
export function useQuotes(symbols: string[]): Map<string, Quote> {
  const key = symbols.join(), [m, setM] = useState(() => new Map<string, Quote>())
  useEffect(() => {
    const cur = new Map<string, Quote>()
    for (const s of symbols) { const q = lastQuote(s); if (q) cur.set(s, q) }
    setM(new Map(cur))
    let t: ReturnType<typeof setTimeout> | null = null
    const off = watchQuotes(symbols, q => { cur.set(q.symbol, q); t ??= setTimeout(() => { t = null; setM(new Map(cur)) }, 250) })
    return () => { off(); if (t) clearTimeout(t) }
  }, [key])
  return m
}
/** Why a list has no prices, if its source is failing. */
export function useIssue(symbols: string[]): FeedError | null {
  const [, bump] = useReducer((x: number) => x + 1, 0)
  useEffect(() => onQuoteIssue(bump), [])
  return quoteIssue(symbols)
}
/** Company name of a symbol, as soon as it is known. */
export const useName = (symbol: string) => useSyncExternalStore(onNames, () => nameOf(symbol))

/** When the newest price of a symbol was made, where prices are collected once an hour. Empty where they are live. */
export function useAge(symbol: string): string {
  const tz = useStore(s => s.settings.tz), [, tick] = useReducer((x: number) => x + 1, 0), on = hourly() && symbol.includes('STOCK:')
  useEffect(() => { if (!on) return; const t = setInterval(tick, 20000), u = setTimeout(tick, 1500); return () => { clearInterval(t); clearTimeout(u) } }, [on, symbol, tick])
  const t = on ? asOf(symbol) : undefined
  return t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz === 'local' ? undefined : tz }) : ''
}
