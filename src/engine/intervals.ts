import type { Bar } from './types'

export type Unit = 's' | 'm' | 'h' | 'D' | 'W' | 'M'
export interface Interval {
  n: number
  unit: Unit
  key: string
  /** Nominal length. Months use 30 days; use bucketEnd for real boundaries. */
  ms: number
  label: string
}

const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
export const DAY = 24 * HOUR
const UNIT_MS: Record<Unit, number> = { s: SEC, m: MIN, h: HOUR, D: DAY, W: 7 * DAY, M: 30 * DAY }
const UNIT_NAME: Record<Unit, string> = { s: 'second', m: 'minute', h: 'hour', D: 'day', W: 'week', M: 'month' }

const cache = new Map<string, Interval | null>()

/**
 * Parse what a trader would type: "5" → 5 minutes, "90", "4h", "D", "3d", "15s", "2W", "M".
 * Lower-case m is minutes and upper-case M is months.
 */
export function parseInterval(input: string): Interval | null {
  const raw = input.trim()
  if (cache.has(raw)) return cache.get(raw)!
  const m = /^(\d*)\s*(s|sec|m|min|h|H|d|D|w|W|M|mo)?$/.exec(raw)
  let out: Interval | null = null
  if (m && (m[1] || m[2])) {
    let n = m[1] ? parseInt(m[1], 10) : 1
    const u = m[2] ?? 'm'
    let unit: Unit =
      u === 's' || u === 'sec' ? 's'
      : u === 'm' || u === 'min' ? 'm'
      : u === 'h' || u === 'H' ? 'h'
      : u === 'd' || u === 'D' ? 'D'
      : u === 'w' || u === 'W' ? 'W'
      : 'M'
    if (unit === 's' && n % 60 === 0) { n /= 60; unit = 'm' }
    if (unit === 'm' && n % 60 === 0) { n /= 60; unit = 'h' }
    if (unit === 'h' && n % 24 === 0) { n /= 24; unit = 'D' }
    const limit: Record<Unit, number> = { s: 3600, m: 1440, h: 24, D: 365, W: 52, M: 12 }
    if (n >= 1 && n <= limit[unit]) {
      out = { n, unit, key: `${n}${unit}`, ms: n * UNIT_MS[unit], label: `${n} ${UNIT_NAME[unit]}${n > 1 ? 's' : ''}` }
    }
  }
  cache.set(raw, out)
  return out
}

export function iv(key: string): Interval {
  const r = parseInterval(key)
  if (!r) throw new Error(`Unknown interval "${key}"`)
  return r
}

/** Monday 1970-01-05, so weeks start on Monday like exchanges report them. */
const WEEK0 = 4 * DAY

/** Start of the bucket containing t. Intraday buckets restart each UTC day (or at `dayAnchor`). */
export function bucketStart(t: number, i: Interval, dayAnchor?: number): number {
  switch (i.unit) {
    case 's':
    case 'm':
    case 'h': {
      const base = dayAnchor ?? Math.floor(t / DAY) * DAY
      return base + Math.floor((t - base) / i.ms) * i.ms
    }
    case 'D':
      return Math.floor(t / DAY / i.n) * i.n * DAY
    case 'W':
      return Math.floor((t - WEEK0) / (7 * DAY) / i.n) * i.n * 7 * DAY + WEEK0
    case 'M': {
      const d = new Date(t)
      const months = d.getUTCFullYear() * 12 + d.getUTCMonth()
      const k = Math.floor(months / i.n) * i.n
      return Date.UTC(Math.floor(k / 12), k % 12, 1)
    }
  }
}

/** End of the bar that starts at t. Bars that start off the clock, such as hourly ones from 14:30, last their full length. */
export function bucketEnd(t: number, i: Interval): number {
  const s = bucketStart(t, i)
  if (s !== t && (i.unit === 's' || i.unit === 'm' || i.unit === 'h')) return t + i.ms
  if (i.unit === 'M') {
    const d = new Date(s)
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i.n, 1)
  }
  if (i.unit === 's' || i.unit === 'm' || i.unit === 'h') {
    return Math.min(s + i.ms, Math.floor(t / DAY) * DAY + DAY)
  }
  return s + i.ms
}

function merge(into: Bar, b: Bar) {
  if (b.h > into.h) into.h = b.h
  if (b.l < into.l) into.l = b.l
  into.c = b.c
  into.v += b.v
  if (b.b !== undefined) into.b = (into.b ?? 0) + b.b
}

/**
 * Roll bars up into a larger interval.
 * @param session anchor intraday buckets to the first bar of each trading session instead of 00:00 UTC
 */
export function aggregate(bars: Bar[], i: Interval, session = false): Bar[] {
  const out: Bar[] = []
  let cur: Bar | null = null
  let prev = -Infinity
  let anchor: number | undefined
  const intraday = i.unit === 's' || i.unit === 'm' || i.unit === 'h'
  for (const b of bars) {
    if (session && intraday) {
      // A night without trades starts a new session. Going by the date would split sessions that run past midnight UTC.
      if (b.t - prev > 7 * HOUR) anchor = b.t
      prev = b.t
    }
    const s = bucketStart(b.t, i, session && intraday ? anchor : undefined)
    if (cur && cur.t === s) merge(cur, b)
    else { cur = { ...b, t: s }; out.push(cur) }
  }
  return out
}

/** Largest native interval that divides the requested one evenly. */
export function baseInterval(want: Interval, native: string[]): Interval | null {
  let best: Interval | null = null
  for (const key of native) {
    const c = iv(key)
    const ok =
      want.unit === 'M' ? (c.unit === 'M' ? want.n % c.n === 0 : c.ms <= DAY)
      : want.unit === 'W' ? (c.unit === 'W' ? want.n % c.n === 0 : c.unit !== 'M' && c.ms <= DAY)
      : want.unit === 'D' ? c.unit !== 'M' && c.unit !== 'W' && want.ms % c.ms === 0
      : c.ms <= want.ms && want.ms % c.ms === 0
    if (ok && (!best || c.ms > best.ms)) best = c
  }
  return best
}

export const FAVORITE_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1D', '1W']
export const ALL_INTERVALS: { group: string; items: string[] }[] = [
  { group: 'Seconds', items: ['1s', '5s', '10s', '15s', '30s'] },
  { group: 'Minutes', items: ['1m', '3m', '5m', '10m', '15m', '30m', '45m'] },
  { group: 'Hours', items: ['1h', '2h', '3h', '4h', '6h', '8h', '12h'] },
  { group: 'Days', items: ['1D', '3D', '1W', '2W', '1M', '3M'] },
]
