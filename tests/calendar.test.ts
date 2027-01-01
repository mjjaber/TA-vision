import { describe, expect, it } from 'vitest'
import { closed, early, future, sessions } from '../src/engine/calendar'
import { aggregate, DAY, iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'

const bar = (t: number): Bar => ({ t, o: 1, h: 1, l: 1, c: 1, v: 1 }), at = (s: string) => Date.parse(`${s}Z`), iso = (t: number, n = 10) => new Date(t).toISOString().slice(0, n)
/** Trading days up to and including a date. */
const daily = (end: string, n = 120) => { const out: Bar[] = []; for (let t = at(`${end}T00:00`); out.length < n; t -= DAY) if (!closed(t)) out.unshift(bar(t)); return out }
const hourly = (end: string, n = 30, bars = 7) => daily(end, n).flatMap(d => Array.from({ length: bars }, (_, k) => bar(d.t + 14.5 * 36e5 + k * 36e5)))

describe('calendar', () => {
  it('counts trading days, also in years with days of mourning and before Juneteenth was one', () => {
    const n = (a: string, b: string) => sessions(Date.parse(a), Date.parse(b)); expect(n('2020-01-01', '2026-12-31')).toBe(1759); expect(n('2001-09-10', '2001-09-17')).toBe(2); expect(n('1985-09-26', '1985-09-30')).toBe(2); expect(n('2021-06-18', '2021-06-18')).toBe(1); expect(n('2022-06-20', '2022-06-20')).toBe(0); expect(n('2025-01-08', '2025-01-10')).toBe(2); expect(n('2027-01-01', '2027-01-03')).toBe(0)
  })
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
    const mid = hourly('2026-12-31').slice(0, -4); expect(iso(future(mid, iv('1h')).time(1), 16)).toBe('2026-12-31T17:30')
  })
  it('knows the short days of the US exchanges', () => {
    const y = (n: number) => Array.from({ length: 366 }, (_, k) => Date.UTC(n, 0, 1) + k * DAY).filter(t => new Date(t).getUTCFullYear() === n && early(t)).map(t => iso(t).slice(5))
    expect(y(2024)).toEqual(['07-03', '11-29', '12-24']); expect(y(2025)).toEqual(['07-03', '11-28', '12-24']); expect(y(2026)).toEqual(['11-27', '12-24']); expect(y(2027)).toEqual(['11-26'])
    // They end at one o'clock, whether they are over or still ahead.
    const short = [...hourly('2026-12-23'), ...hourly('2026-12-24', 1, 4)], f = future(short, iv('1h')), g = future(hourly('2026-12-23'), iv('1h'))
    expect([1, 2].map(k => iso(f.time(k), 16))).toEqual(['2026-12-28T14:30', '2026-12-28T15:30']); expect(iso(future(short.slice(0, -1), iv('1h')).time(1), 16)).toBe('2026-12-24T17:30')
    expect([1, 4, 5].map(k => iso(g.time(k), 16))).toEqual(['2026-12-24T14:30', '2026-12-24T17:30', '2026-12-28T14:30'])
  })
  it('gives Toronto no US half days', () => {
    // It opens with New York, but works on Thanksgiving.
    const us = hourly('2026-11-25'), open = [...us, ...us.slice(-7).map(b => bar(b.t + DAY))]
    expect([1, 5, 8].map(k => iso(future(open, iv('1h')).time(k), 16))).toEqual(['2026-11-27T14:30', '2026-11-27T18:30', '2026-11-30T14:30'])
    // It has holidays of its own: its Thanksgiving is the one in October.
    const summer = Array.from({ length: 114 }, (_, k) => Date.UTC(2026, 5, 18) + k * DAY).filter(t => ![0, 6].includes(new Date(t).getUTCDay())).flatMap(t => Array.from({ length: 7 }, (_, k) => bar(t + 13.5 * 36e5 + k * 36e5)))
    expect(iso(summer.at(-1)!.t, 10)).toBe('2026-10-09'); expect(iso(future(summer, iv('1h')).time(1), 16)).toBe('2026-10-13T13:30'); expect(iso(future(summer.filter(b => iso(b.t, 10) !== '2026-06-19' && iso(b.t, 10) !== '2026-07-03'&& iso(b.t, 10) !== '2026-09-07'), iv('1h')).time(1), 16)).toBe('2026-10-12T13:30')
    expect(early(Date.UTC(2026, 11, 24), true)).toBe(true); expect(early(Date.UTC(2026, 10, 27), true)).toBe(false); expect(early(Date.UTC(2025, 6, 3), true)).toBe(false)
    expect([1, 5].map(k => iso(future(us, iv('1h')).time(k), 16))).toEqual(['2026-11-27T14:30', '2026-11-30T14:30'])
  })
  /** Sessions of `n` hourly bars that begin at an hour, given in UTC. */
  const at2 = (end: string, hour: number, n: number, len = 30) => { const out: Bar[] = []; for (let t = at(`${end}T00:00`); out.length < len * n; t -= DAY) if (![0, 6].includes(new Date(t).getUTCDay())) out.unshift(...Array.from({ length: n }, (_, k) => bar(t + (hour + k) * 36e5))); return out }
  it('keeps the opening hour of an exchange when the clocks change', () => {
    const open = (b: Bar[]) => iso(future(b, iv('1h')).time(1), 16)
    expect(open(at2('2026-03-06', 14.5, 7))).toBe('2026-03-09T13:30'); expect(open(at2('2026-10-30', 13.5, 7))).toBe('2026-11-02T14:30')
    expect(open(at2('2026-03-27', 8, 9))).toBe('2026-03-30T07:00'); expect(open(at2('2026-10-23', 7, 9))).toBe('2026-10-26T08:00')
    // Tokyo never changes them.
    expect(open(at2('2026-03-06', 0, 7))).toBe('2026-03-09T00:00')
  })
  it('knows that Monday in Sydney begins on Sunday evening in London', () => {
    const b = at2('2026-08-07', 0, 6), s = b.map(x => bar(x.t - DAY + 23 * 36e5)); expect(iso(future(b, iv('1h')).time(1), 16)).toBe('2026-08-10T00:00')
    expect(iso(future(s, iv('1h')).time(1), 16)).toBe('2026-08-09T23:00'); expect(iso(future(s, iv('1h')).time(7), 16)).toBe('2026-08-10T23:00')
  })
  it('does not put US holidays on other exchanges', () => {
    expect(iso(future(at2('2026-11-25', 8, 9), iv('1h')).time(1), 16)).toBe('2026-11-26T08:00'); expect(iso(future(at2('2026-12-24', 8, 9), iv('1h')).time(1), 16)).toBe('2026-12-28T08:00')
  })
  it('goes on with the next day when the source says that a day is over', () => {
    const b = at2('2026-12-24', 8, 9).slice(0, -4); expect(iso(future(b, iv('1h')).time(1), 16)).toBe('2026-12-24T13:00'); expect(iso(future(b, iv('1h'), true).time(1), 16)).toBe('2026-12-28T08:00'); expect(iso(future(b, iv('1h'), true).time(2), 16)).toBe('2026-12-28T09:00')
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
