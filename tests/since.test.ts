import { describe, expect, it } from 'vitest'
import { describe as words, dated, needs, type Cond } from '../src/engine/conditions'
import { closed } from '../src/engine/calendar'
import { indicatorById } from '../src/engine/indicators'
import { aggregate, DAY, iv } from '../src/engine/intervals'
import { changeSince, daysBack, daysOf, isFrom, readIn, readSince, sinceWords, unitBefore, yearDays } from '../src/engine/since'
import type { Bar } from '../src/engine/types'
import { params } from '../src/state/clean'
import { scan } from '../src/state/scan'

/** One bar for each trading day, and its close is the number of the bar, from 100 on. */
const bars = (from: string, to: string, at = 0) => { const out: Bar[] = []; for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) if (!closed(t)) { const c = 100 + out.length; out.push({ t: t + at, o: c, h: c + 1, l: c - 1, c, v: 1000 }) } return out }
const over = (b: Bar[], from: string, ms = DAY, days?: Bar[]) => changeSince(b.map(x => x.t), b.map(x => x.c), ms, from, days && daysOf(days)), last = (b: Bar[], from: string, ms = DAY, days?: Bar[]) => over(b, from, ms, days).at(-1)!, close = (b: Bar[], day: string) => b.findLast(x => x.t < Date.parse(day) + DAY)!.c
const rise = (b: Bar[], a: string, z: string) => (close(b, z) / close(b, a) - 1) * 100

describe('a change since a day', () => {
  const b = bars('2023-06-01', '2026-07-01')
  it('is counted from the last close before the day', () => {
    expect(last(b, '2026-01-01')).toBeCloseTo(rise(b, '2025-12-31', '2026-07-01'), 9); expect(last(b, 'year')).toBe(last(b, '2026-01-01')); expect(last(b, '2024-03-15')).toBeCloseTo(rise(b, '2024-03-14', '2026-07-01'), 9)
    // It does not matter whether the bar of today is there, or that bars begin at the open.
    const c = b.slice(0, -1), d = bars('2023-06-01', '2026-07-01', 13.5 * 36e5); expect(last(c, 'year')).toBeCloseTo(rise(c, '2025-12-31', '2026-06-30'), 9); expect(last(d, 'year')).toBe(last(b, 'year'))
  })
  it('stays as it was after the end of a time', () => { expect(last(b, '2024-01-01/2024-12-31')).toBeCloseTo(rise(b, '2023-12-31', '2024-12-31'), 9); expect(last(b, '2026-01-01/2026-12-31')).toBe(last(b, 'year')) })
  it('is unknown without a close before it', () => { expect(last(b, '2023-06-01')).toBeNaN(); expect(last(b, '2020-01-01')).toBeNaN(); expect(last(b, '2022-01-01/2022-12-31')).toBeNaN(); expect(last(b, '2027-01-01')).toBeNaN() })
  it('begins anew each year, and on the first of January still shows the year before', () => {
    const q = bars('2024-06-03', '2026-12-31'), v = changeSince(q.map(x => x.t), q.map(x => x.c), DAY, 'year'), i = q.findIndex(x => x.t >= Date.parse('2026-01-01'))
    expect(v[0]).toBeNaN(); expect(v[i]).toBeCloseTo((q[i].c / q[i - 1].c - 1) * 100, 9); expect(v[i - 1]).toBeCloseTo(rise(q, '2024-12-31', '2025-12-31'), 9); expect(v.at(-1)).toBeCloseTo(rise(q, '2025-12-31', '2026-12-31'), 9)
  })
  it('is the same on bars of every size', () => {
    const d = bars('2024-06-03', '2026-07-01', 14.5 * 36e5), h = d.slice(-120).flatMap(x => Array.from({ length: 7 }, (_, k) => ({ ...x, c: k === 6 ? x.c : x.c - 0.5, t: x.t + k * 36e5 }))), from = ['year', '2025-06-15', '2026-03-01', '2026-05-16', '2024-09-02/2025-03-31', '2026-02-01/2026-02-28', '2026-06-20/2026-12-31']
    for (const f of from) {
      const want = last(d, f); expect(want).not.toBeNaN()
      for (const k of ['30m', '1h', '2h', '3h', '4h', '6h', '8h', '12h']) expect([k, f, last(aggregate(h, iv(k)), f, iv(k).ms, d)]).toEqual([k, f, want])
      for (const k of ['3D', '1W', '2W', '1M', '3M', '12M']) expect([k, f, last(aggregate(d, iv(k)), f, iv(k).ms, d)]).toEqual([k, f, want])
    }
  })
  it('belongs to the day on which a longer bar closed', () => {
    const d = bars('2024-06-03', '2026-07-01'), w = aggregate(d, iv('1W')), v = over(w, 'year', iv('1W').ms, d), at = (x: string) => w.findIndex(b => b.t === Date.parse(x))
    // The week from December 29, 2025 ends on January 2, 2026.
    expect(v[at('2025-12-29')]).toBeCloseTo(rise(d, '2025-12-31', '2026-01-02'), 9); expect(v[at('2025-12-22')]).toBeCloseTo(rise(d, '2024-12-31', '2025-12-26'), 9); expect(v[0]).toBeNaN()
    const q = over(w, '2025-06-04/2025-06-25', iv('1W').ms, d); expect([q[at('2025-05-26')], q[at('2025-06-02')], q[at('2025-06-16')], q[at('2025-06-23')], q.at(-1)]).toEqual([NaN, rise(d, '2025-06-03', '2025-06-06'), rise(d, '2025-06-03', '2025-06-20'), rise(d, '2025-06-03', '2025-06-25'), rise(d, '2025-06-03', '2025-06-25')].map(x => (Number.isNaN(x) ? x : expect.closeTo(x, 9))))
  })
  it('does not guess from long bars alone', () => { expect(last(aggregate(b, iv('1W')), '2026-02-01', iv('1W').ms)).toBeNaN() })
  it('asks for enough days', () => {
    const now = Date.parse('2026-07-01T20:00Z'); for (const f of ['2023-06-02', '2024-01-01', '2026-06-30', 'year']) { const n = daysBack(f, false, now); expect(Number.isFinite(last(b.slice(-n), f))).toBe(true); expect(n).toBeLessThan(900) }
    expect(daysBack('year', false, Date.parse('2027-01-04T12:00Z'))).toBeGreaterThan(252); expect(daysBack('2020-01-01', true, now)).toBeGreaterThan(2374)
  })
  it('works as a rule and as a column of a list', () => {
    const rule = (from: string, v: number): Cond => ({ k: 'cmp', a: { k: 'ind', id: 'since', p: { from }, plot: 'v' }, op: '>', b: { k: 'num', v } }), x = rise(b, '2023-12-31', '2026-07-01')
    expect(words(rule('2024-01-01', 50))).toBe('Change since Jan 1, 2024 is above 50%'); expect(dated([rule('year', 5), { k: 'signal', id: 'since', p: { from: '2024-01-01' }, sig: 'up' }])).toEqual(['year', '2024-01-01']); expect(words({ k: 'signal', id: 'since', p: { from: '2024-01-01' }, sig: indicatorById.get('since')!.signals![0].k })).toMatch(/^Change since Jan 1, 2024: /); expect(needs([rule('2024-01-01', 50)])).toBeLessThan(300)
    const w = aggregate(b, iv('1W')); expect(scan('STOCK:A', w, iv('1W').ms, [rule('2024-01-01', x - 0.1)], undefined, Date.now(), '2024-01-01', b)).toMatchObject({ hit: true, over: expect.closeTo(x, 9) })
    expect(scan('STOCK:A', b, DAY, [rule('2024-01-01', x - 0.1)], undefined, Date.now(), '2024-01-01')).toMatchObject({ hit: true }); expect(scan('STOCK:A', b, DAY, [rule('2024-01-01', x + 0.1)])!.hit).toBe(false); expect(scan('STOCK:A', b, DAY, [], undefined, Date.now(), '2024-01-01')!.over).toBeCloseTo(x, 9)
    expect(params('since', { from: '2024-02-30' })).toEqual({ from: 'year' }); expect(params('since', { from: '2024-01-01/2024-12-31' })).toEqual({ from: '2024-01-01/2024-12-31' })
  })
})
describe('days in words', () => {
  const now = Date.parse('2026-07-01T14:10Z'), at = (s: string, t = now) => readSince(s, t)?.from
  it('reads them', () => {
    expect(['since 2020', 'since march 2024', 'since late march 2024', 'since mid 2022', 'since late 2023', 'since the end of 2024', 'since the end of november 2024', 'since may 3, 2023', 'since may 3rd 2023', 'since 3 may 2023', 'since 2024-03-15', 'since 3/15/24', 'since march of 2020', 'since sept. 2025', 'since october last year', 'since may 3 this year'].map(s => at(s))).toEqual(['2020-01-01', '2024-03-01', '2024-03-21', '2022-07-01', '2023-10-01', '2025-01-01', '2024-12-01', '2023-05-03', '2023-05-03', '2023-05-03', '2024-03-15', '2024-03-15', '2020-03-01', '2025-09-01', '2025-10-01', '2026-05-03'])
    expect(['since january', 'since january 1', 'since the start of the year', 'since the beginning of this year'].map(s => at(s))).toEqual(['year', 'year', 'year', 'year'])
    expect(['since february 30', 'since 13/13/2024', 'since 2029', 'since july 4, 2026', 'since yesterday', 'since market open', 'since marvel', 'since may 50%'].map(s => at(s))).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined, '2026-05-01'])
  })
  it('takes the last one if no year is said', () => { expect(at('since march')).toBe('2026-03-01'); expect(at('since october')).toBe('2025-10-01'); expect(at('since july')).toBe('2025-07-01'); expect(at('since july', Date.parse('2026-07-01T22:00Z'))).toBe('2026-07-01'); expect(readIn('in december', now)?.from).toBe('2025-12-01/2025-12-31'); expect(readIn('in june', now)?.from).toBe('2026-06-01/2026-06-30'); expect(['in may 2024', 'in march last year', 'in may and june 2025', 'from october to march 2025', 'between march and june', 'in october to december', 'in march and june', 'in june 50', 'from march', 'in may and 2024'].map(x => readIn(x, now)?.from)).toEqual(['2024-05-01/2024-05-31', '2025-03-01/2025-03-31', '2025-05-01/2025-06-30', '2024-10-01/2025-03-31', '2026-03-01/2026-06-30', '2025-10-01/2025-12-31', undefined, undefined, undefined, undefined]) })
  it('says them', () => { expect(['year', '2020-01-01', '2024-01-01/2024-12-31', '2024-02-01/2024-02-29', '2024-02-01/2024-03-15', 'x'].map(sinceWords)).toEqual(['this year', 'since Jan 1, 2020', 'in 2024', 'in February 2024', 'from Feb 1, 2024 to Mar 15, 2024', 'since an unknown day']); expect(['year', '2024-02-30', '2024-01-01/2023-01-01', '2024-01-01/2024-02-01/2024-03-01', 5].map(isFrom)).toEqual([true, false, false, false, false]) })
  it('knows the month, quarter and year before', () => { expect([unitBefore('month', now), unitBefore('quarter', now), unitBefore('year', now), unitBefore('month', Date.parse('2027-01-01T12:00Z'))]).toEqual(['2026-06-01/2026-06-30', '2026-04-01/2026-06-30', '2025-01-01/2025-12-31', '2026-12-01/2026-12-31']); expect([yearDays(Date.parse('2026-07-01T20:00Z')), yearDays(Date.parse('2027-01-01T20:00Z'))]).toEqual([124, 251]) })
})
