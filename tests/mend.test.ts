import { describe, expect, it } from 'vitest'
import { parted, payer } from '../src/engine/dividends'
import { mendBars, mendEvents } from '../src/engine/mend'
import type { Bar, Events } from '../src/engine/types'

const DAY = 864e5, day = (s: string) => Date.parse(s)
/** Five days before and five days from `at` on. */
const bars = (at: string, before: number, after: number): Bar[] => Array.from({ length: 10 }, (_, i) => { const c = i < 5 ? before : after; return { t: day(at) + (i - 5) * DAY, o: c, h: c * 1.01, l: c * 0.99, c, v: 100 } })
const ev = (split: [string, number][], div: [string, number][]): Events => ({ split: split.map(([d, r]) => [day(d), r]), div: div.map(([d, a]) => [day(d), a]) })

describe('events that the source gets wrong', () => {
  it('leaves everything else alone', () => {
    const b = bars('2024-10-02', 48, 44), e = ev([['2020-08-31', 4]], [['2024-08-12', 0.25]])
    expect(mendBars('AAPL', b)).toBe(b); expect(mendEvents('AAPL', e)).toBe(e); expect(mendBars('TRP', [])).toEqual([])
  })
  it('adds a spin-off that is missing, in the prices, the dividends and the events', () => {
    const b = mendBars('TRP', bars('2024-10-02', 48.37, 44.03)), e = mendEvents('TRP', ev([], [['2024-09-27', 0.65], ['2024-12-31', 0.573]]))
    expect(b[4].c).toBeCloseTo(48.37 / 1.0989); expect(b[5].c).toBe(44.03); expect(b[4].h).toBeCloseTo((48.37 * 1.01) / 1.0989); expect(b[4].v).toBe(100)
    expect(e.split.at(-1)).toEqual([day('2024-10-02'), 1.0989]); expect(parted('TRP', e.split.at(-1)!)).toEqual([1, 1.0989]); expect(e.div.map(d => d[1])).toEqual([expect.closeTo(0.65 / 1.0989, 5), 0.573])
  })
  it('does nothing once the source has mended it', () => {
    const b = bars('2024-10-02', 44.02, 44.03); expect(mendBars('TRP', b)).toEqual(b)
    const e = ev([['1998-07-10', 1.247], ['2024-10-03', 1.1]], [['2024-09-27', 0.59]]); expect(mendEvents('TRP', e)).toEqual(e)
    const v = bars('2015-08-18', 60, 59.8); expect(mendBars('VTR', v)).toEqual(v); expect(mendEvents('VTR', ev([['2015-08-18', 1.142]], [['2015-06-03', 0.69]])).div[0][1]).toBe(0.69)
  })
  it('takes a part of the company out of the dividends', () => {
    const e = mendEvents('MO', ev([['1997-04-11', 3]], [['2007-03-13', 0.86], ['2007-04-02', 21.909], ['2008-03-17', 0.75], ['2008-03-31', 51.06], ['2008-06-12', 0.29]]))
    expect(e.div.map(d => d[1])).toEqual([expect.closeTo(0.86 / 1.3325 / 3.2424, 4), expect.closeTo(0.75 / 3.2424, 4), 0.29]); expect(e.split.slice(1).map(x => parted('MO', x))).toEqual([[1, 1.3325], [1, 3.2424]])
    // Where the splits have it already, only the payment goes.
    const d = mendEvents('DHR', ev([['2016-07-05', 1.319]], [['2016-06-22', 0.12], ['2016-07-05', 24.56]])); expect(d).toEqual(ev([['2016-07-05', 1.319]], [['2016-06-22', 0.12]]))
  })
  it('splits an event into new shares and a part handed out', () => {
    const e = mendEvents('EXPE', ev([['2011-12-21', 0.5]], [['2011-11-16', 0.14], ['2011-12-21', 15.125]])), b = mendBars('EXPE', bars('2011-12-21', 57.1, 27.89))
    expect(parted('EXPE', e.split[0])).toEqual([0.5, 2.1266]); expect(e.div).toHaveLength(1); expect(b[4].c).toBeCloseTo(57.1 / 2.1266); expect(b[5].c / b[4].c).toBeCloseTo(1.039, 2)
    const f = mendBars('FWONK', bars('2016-04-18', 27.08, 17.55).map((x, i) => (i === 5 ? { ...x, o: 27.08, h: 27.14 } : x))); expect(f[4].c).toBeCloseTo(17.55, 1); expect(f[5].o).toBeCloseTo(17.55, 1); expect(f[5].h).toBeGreaterThanOrEqual(f[5].o); expect(f[5].h).toBeLessThan(18)
    // A payment for an old share, on a day on which two became one. And one that came days too early.
    expect(mendEvents('TMUS', ev([['2013-05-01', 0.5]], [['2013-05-01', 4.06]])).div[0][1]).toBe(8.12); expect(mendEvents('NGG', ev([['2017-05-22', 0.9167]], [['2017-05-17', 5.422]])).div[0]).toEqual([day('2017-05-22'), expect.closeTo(5.915, 3)])
  })
  it('drops payments of another company and prices that were never paid', () => {
    expect(mendEvents('COR', ev([], [['2019-02-15', 0.4], ['2019-03-28', 1.1], ['2019-05-17', 0.4]])).div.map(d => d[1])).toEqual([0.4, 0.4])
    const b = bars('2014-11-26', 17.5, 17.9); b[5].c = 23.2; b[5].h = 23.2; expect(mendBars('UBS', b)[5]).toMatchObject({ c: 17.55, h: 17.55 }); expect(mendBars('UBS', bars('2014-11-26', 17.5, 17.9))[5].c).toBe(17.9)
    expect(mendBars('SU', bars('1993-12-01', 0.039, 1.41))).toHaveLength(5)
  })
})

describe('the growth of dividends', () => {
  const now = Date.UTC(2026, 11, 31), at = (y: number, m: number, d = 10) => Date.UTC(y, m - 1, d)
  it('sets a payment apart that comes on top of a usual one', () => {
    const div: [number, number][] = []; for (let y = 2018; y <= 2026; y++) for (const m of [3, 6, 9, 12]) div.push([at(y, m), 0.5])
    div.push([at(2026, 6, 20), 0.9]); div.sort((a, b) => a[0] - b[0]); const p = payer(div, now)!; expect(p.extra).toBeCloseTo(0.9); expect(p.grew).toBeCloseTo(0, 6)
    // A larger one in its place is a raise.
    const up = div.filter(d => d[1] !== 0.9).map(([t, a]): [number, number] => [t, t >= at(2026, 9) ? 0.9 : a]); expect(payer(up, now)!.extra).toBe(0)
  })
  it('compares years of a monthly payer by what was paid in all when there are more payments', () => {
    const div: [number, number][] = []; for (let y = 2020; y <= 2026; y++) { for (let m = 1; m <= 12; m++) div.push([at(y, m), 0.01]); if (y > 2023) for (const m of [3, 6, 9, 12]) div.push([at(y, m, 25), 0.05]) }
    div.sort((a, b) => a[0] - b[0]); expect(payer(div, now)!.grew).toBeGreaterThan(15)
  })
})
