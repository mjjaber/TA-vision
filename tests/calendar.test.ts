import { describe, expect, it } from 'vitest'
import { closed, future } from '../src/engine/calendar'
import { aggregate, DAY, iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'

const bar = (t: number): Bar => ({ t, o: 1, h: 1, l: 1, c: 1, v: 1 }), at = (s: string) => Date.parse(`${s}Z`), iso = (t: number, n = 10) => new Date(t).toISOString().slice(0, n)
/** Trading days up to and including a date. */
const daily = (end: string, n = 120) => { const out: Bar[] = []; for (let t = at(`${end}T00:00`); out.length < n; t -= DAY) if (!closed(t)) out.unshift(bar(t)); return out }
const hourly = (end: string, n = 30, bars = 7) => daily(end, n).flatMap(d => Array.from({ length: bars }, (_, k) => bar(d.t + 14.5 * 36e5 + k * 36e5)))

describe('calendar', () => {
  it('knows when the US exchanges are closed', () => {
    const y = (n: number) => Array.from({ length: 366 }, (_, k) => Date.UTC(n, 0, 1) + k * DAY).filter(t => new Date(t).getUTCFullYear() === n && closed(t) && ![0, 6].includes(new Date(t).getUTCDay())).map(t => iso(t).slice(5))
    expect(y(2026)).toEqual(['01-01', '01-19', '02-16', '04-03', '05-25', '06-19', '07-03', '09-07', '11-26', '12-25'])
    expect(y(2027)).toEqual(['01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24'])
    expect(y(2022)).toEqual(['01-17', '02-21', '04-15', '05-30', '06-20', '07-04', '09-05', '11-24', '12-26'])
  })
  it('continues a daily chart on trading days', () => {
    const f = future(daily('2026-12-31'), iv('1D')); expect(iso(f.time(1))).toBe('2027-01-04'); expect(iso(f.time(20))).toBe('2027-02-01'); expect(f.time(0)).toBe(at('2026-12-31T00:00'))
  })
  it('continues an hourly chart with the hours of a whole session', () => {
    const f = future(hourly('2026-12-31'), iv('1h')); expect(iso(f.time(1), 16)).toBe('2027-01-04T14:30'); expect(iso(f.time(7), 16)).toBe('2027-01-04T20:30'); expect(iso(f.time(8), 16)).toBe('2027-01-05T14:30')
    // In the middle of a session, and after a short day, the next bars still follow the usual hours.
    const mid = hourly('2026-12-31').slice(0, -4), short = [...hourly('2026-12-23'), ...hourly('2026-12-24', 1, 4)]
    expect(iso(future(mid, iv('1h')).time(1), 16)).toBe('2026-12-31T17:30'); expect(iso(future(short, iv('1h')).time(4), 16)).toBe('2026-12-28T14:30')
  })
  it('continues weeks and months', () => {
    const d = daily('2026-12-31', 900); expect(iso(future(aggregate(d, iv('1W')), iv('1W')).time(2))).toBe('2027-01-11'); expect(iso(future(aggregate(d, iv('1M')), iv('1M')).time(2))).toBe('2027-02-01')
  })
  it('finds the way back, also between bars and very far out', () => {
    for (const [b, k] of [[daily('2026-12-31'), '1D'], [hourly('2026-12-31'), '1h'], [[bar(0), bar(1)], '5m']] as const) {
      const f = future(b as Bar[], iv(k)); let was = -Infinity
      for (const x of [0, 0.4, 1, 1.5, 6, 7.25, 20, 333.3, 2999, 3500.5, 90000]) { const t = f.time(x); expect(t).toBeGreaterThan(was); was = t; expect(f.place(t)).toBeCloseTo(x, 5) }
      expect(future(b as Bar[], iv(k)).place(f.time(50000))).toBeCloseTo(50000, 4)
    }
    expect(future([], iv('1D')).time(3)).toBe(3 * DAY)
  })
  it('runs on evenly where bars keep no hours', () => {
    const all = Array.from({ length: 300 }, (_, k) => bar(k * 3e5)); expect(future(all, iv('5m')).time(3)).toBe(302 * 3e5)
    const bricks = [0, 1, 1, 5, 9, 9, 30].map(x => bar(x * DAY)); expect(future(bricks, iv('1D')).time(2)).toBe(32 * DAY)
  })
})
