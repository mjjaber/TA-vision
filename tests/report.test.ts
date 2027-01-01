import { afterEach, describe, expect, it, vi } from 'vitest'
import { newCell } from '../src/state/store'
import { CellRuntime } from '../src/state/runtime'
import { adjusted, falling, growth, payer, share, splitText, yieldOf } from '../src/engine/dividends'
import { barAt, falls, gain, lasted, LOOK, moments, monthsBack, NEXT, risk, seasons, story, under } from '../src/engine/report'
import { alike, market } from '../src/engine/study'
import { cleanLayout, useStore } from '../src/state/store'
import { eventsOf, shortFormula } from '../src/data/feed'
import { simMarket } from '../src/data/sim'
import { logSteps, steps } from '../src/ui/Report'
import * as ta from '../src/engine/ta'
import type { Bar } from '../src/engine/types'

const DAY = 864e5, U = Date.UTC
const mk = (t: number, c: number): Bar => ({ t, o: c, h: c * 1.01, l: c * 0.99, c, v: 100 })
/** Working days from a date on. */
const week = (from: number, n: number, f: (i: number) => number) => { const out: Bar[] = []; for (let t = from; out.length < n; t += DAY) if (new Date(t).getUTCDay() % 6) out.push(mk(t, f(out.length))); return out }
/** The same steps on every run. */
const noise = (a: number) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5 }

describe('dividends', () => {
  it('fall on the first bar without the right to them', () => {
    const d = week(U(2026, 0, 5), 10, () => 100)
    // A Saturday belongs to the Monday after it. What came before the first bar or after the last one has no place.
    expect(falling(d, [[U(2025, 0, 1), 1], [U(2026, 0, 7), 2], [U(2026, 0, 10), 3], [U(2026, 0, 17), 4]])).toEqual([[2, 2], [5, 3]])
    const w = [0, 7, 14].map(k => mk(U(2026, 0, 5) + k * DAY, 100))
    expect(falling(w, [[U(2026, 0, 5), 1], [U(2026, 0, 7), 2], [U(2026, 0, 12), 3], [U(2026, 0, 22), 4], [U(2026, 0, 29), 5]], 7 * DAY)).toEqual([[0, 1], [0, 2], [1, 3], [2, 4]])
    const h = [14, 15, 16, 38, 39].map(k => mk(U(2026, 0, 5) + k * 36e5, 100)); expect(falling(h, [[U(2026, 0, 6), 1]], 36e5)).toEqual([[3, 1]]); expect(falling([], [[1, 1]])).toEqual([])
  })
  it('lower the prices before them and leave the newest alone', () => {
    const b = [100, 100, 99, 99, 50].map((c, i) => mk(U(2026, 0, 5) + i * DAY, c)), a = adjusted(b, [[b[2].t, 1], [b[4].t, 9.9]])
    expect(a.map(x => +x.c.toFixed(4))).toEqual([89.1, 89.1, 89.1, 89.1, 50]); expect(a[0].h).toBeCloseTo(89.1 * 1.01); expect(a[0].v).toBe(100); expect(b[0].c).toBe(100)
    expect(adjusted(b, [])).toBe(b); expect(adjusted(b, [[b[0].t, 5]])).toBe(b)
    // More than the price itself cannot be right.
    expect(adjusted(b, [[b[2].t, 500]]).map(x => x.c)).toEqual(b.map(x => x.c))
  })
  it('add up to the same return either way', () => {
    const b = week(U(2020, 0, 1), 1200, i => 100 + i / 50 + 5 * Math.sin(i / 30)), div = [100, 350, 600, 900].map((i): [number, number] => [b[i].t, 0.8]), g = growth(b, div), a = adjusted(b, div)
    expect(g[0]).toBe(b[0].c); expect(g.at(-1)! / g[0]).toBeCloseTo(a.at(-1)!.c / a[0].c, 3); expect(g.at(-1)! / g[0]).toBeGreaterThan(b.at(-1)!.c / b[0].c * 1.025)
  })
  it('tell how often and how much a company pays', () => {
    const q = (y: number, n: number) => Array.from({ length: n }, (_, k): [number, number] => [U(y, 1 + 3 * k, 8 + (k % 3)), +(0.5 * 1.1 ** (Math.floor(k / 4))).toFixed(4)]), now = U(2026, 11, 31), p = payer(q(2020, 28), now)!
    expect([p.often, p.over, p.extra]).toEqual([4, false, 0]); expect(p.year).toBeCloseTo(2 * 1.1 ** 6, 2); expect(p.grew).toBeCloseTo(10, 1); expect(p.years.map(x => x[0])).toEqual([2020, 2021, 2022, 2023, 2024, 2025, 2026])
    // A special payment counts in what was paid, and not in what is usual.
    const s = payer([...q(2020, 28), [U(2026, 11, 20), 15]], now)!; expect(s.extra).toBe(15); expect(s.grew).toBeCloseTo(10, 1); expect(yieldOf([...q(2020, 28), [U(2026, 11, 20), 15]], 100, now)).toBeCloseTo(p.year, 1)
    expect(payer([1, 2, 3, 4, 5, 6].map((m): [number, number] => [U(2026, m + 5, 1), 0.2]), now)).toMatchObject({ often: 12 }); expect(payer([[U(2025, 5, 1), 1], [U(2025, 11, 1), 1], [U(2026, 5, 1), 1]], now)).toMatchObject({ often: 2, over: false })
    // None for years: it has ended. The years between stay in the row.
    const e = payer([[U(2018, 1, 1), 1], [U(2020, 1, 1), 1]], now)!; expect(e.over).toBe(true); expect(e.years).toEqual([[2018, 1], [2019, 0], [2020, 1], [2021, 0], [2022, 0], [2023, 0], [2024, 0], [2025, 0]]); expect(yieldOf([[U(2018, 1, 1), 1]], 10, now)).toBe(0); expect(payer([], now)).toBeNull()
  })
  it('have readable amounts', () => { expect([0.27, 0.0004, 1.5, 15].map(share)).toEqual(['0.27', '0.0004', '1.50', '15.00']); expect([4, 1.5, 0.1, 0.333333, 1.05, 1.281].map(splitText)).toEqual(['4 for 1', '3 for 2', '1 for 10', '1 for 3', '21 for 20', '1.281 for 1']) })
})

describe('the report of a stock', () => {
  it('counts months and years by the calendar', () => {
    expect(monthsBack(U(2026, 2, 31), 1)).toBe(U(2026, 1, 28)); expect(monthsBack(U(2026, 0, 15), 12)).toBe(U(2025, 0, 15)); expect(monthsBack(U(2026, 0, 31), 2)).toBe(U(2025, 10, 30))
    const b = week(U(2024, 0, 1), 700, i => 100 * 1.0005 ** i), v = ta.from(b, x => x.c), last = b.at(-1)!.t; expect(barAt(b, b[5].t)).toBe(5); expect(barAt(b, b[5].t + 1)).toBe(5); expect(barAt(b, 0)).toBe(-1)
    expect(gain(b, v, b[600].t)).toBeCloseTo((1.0005 ** 99 - 1) * 100, 6); expect(gain(b, v, U(2023, 0, 1))).toBeNull(); expect(gain(b, v, last)).toBeNull(); expect(gain(b, v, monthsBack(last, 24), true)).toBeCloseTo((1.0005 ** 261 - 1) * 100, 0)
  })
  it('finds a month that is different, and none in noise', () => {
    const r = noise(7), made = (sept: number) => { let c = 100; return week(U(2000, 0, 3), 6500, () => c).map(b => { c *= 1 + r() * 0.05 + (new Date(b.t).getUTCMonth() === 8 ? sept : 0.0003); return mk(b.t, c) }) }
    const s = seasons(made(-0.004), U(2024, 5, 15)); expect(s.months.map(m => m.odd)).toEqual(Array.from({ length: 12 }, (_, i) => i === 8)); expect(s.months[8].avg).toBeLessThan(-4); expect(s.months[8].n).toBe(24)
    // Luck alone is rarely called a difference, whatever the number of years.
    const g = noise(9), luck = Array.from({ length: 300 }, (_, k) => { let c = 100; const b = Array.from({ length: (11 + (k % 30)) * 12 }, (_, m) => { c *= 1.008 + 0.07 * (g() + g() + g()); return mk(U(1980, m, 15), c) }); return seasons(b, U(2030, 0, 1)).months.some(m => m.odd) }).filter(Boolean).length; expect(luck).toBeLessThan(300 * 0.08)
    // The months of a year multiply to the year, and the running month is shown but does not count.
    const y = s.years.find(x => x.y === 2010)!; expect((y.m.reduce<number>((p, m) => p * (1 + m! / 100), 1) - 1) * 100).toBeCloseTo(y.all!, 6); expect(s.years[0].y).toBe(2024); expect(seasons([], 0)).toMatchObject({ years: [] })
  })
  it('lists every fall until the old height is reached', () => {
    const c = Float64Array.from([10, 12, 9, 6, 12, 15, 12, 14]), f = falls(c)
    expect(f).toEqual([{ from: 1, low: 3, back: 4, depth: -50 }, { from: 5, low: 6, back: null, depth: expect.closeTo(-20) }]); expect([...under(c)].map(x => Math.round(x))).toEqual([0, 0, -25, -50, 0, 0, -20, -7]); expect(falls(Float64Array.from([1, 2, 3]))).toEqual([])
  })
  it('measures how far a stock goes with the market', () => {
    const r = noise(3), e = noise(11); let m = 100, s = 50; const mb: Bar[] = [], sb: Bar[] = []; for (const b of week(U(2024, 0, 1), 400, () => 1)) { const x = r() * 0.02; m *= 1 + x; s *= 1 + 1.5 * x + e() * 0.002; mb.push(mk(b.t, m)); sb.push(mk(b.t, s)) }
    const k = risk(sb, mb); expect(k.beta).toBeCloseTo(1.5, 1); expect(k.corr).toBeGreaterThan(0.98); expect(k.vol).toBeCloseTo(1.5 * (0.02 / Math.sqrt(12)) * Math.sqrt(252) * 100, -1)
    for (let i = 1; i < sb.length; i++) { expect(sb[i].c / sb[i - 1].c).toBeLessThanOrEqual(sb[k.best].c / sb[k.best - 1].c); expect(sb[i].c / sb[i - 1].c).toBeGreaterThanOrEqual(sb[k.worst].c / sb[k.worst - 1].c) }
    expect(risk(sb)).toMatchObject({ beta: null, corr: null })
  })
  it('finds moments that looked the same, and never one that overlaps the present', () => {
    const r = noise(5); let c = 100; const b = week(U(2010, 0, 4), 3000, () => 1).map((x, i) => { const k = i % 500; c *= 1 + r() * 0.002 + (k > 440 && k <= 460 ? 0.01 : k > 460 && k <= 480 ? -0.01 : 0); return mk(x.t, c) }).slice(0, 2981), m = moments(b)!
    // Six times the same hill. The five before today come first.
    expect(m.at.slice(0, 5).map(i => Math.round((i - 480) / 500) * 500 + 480 - i).every(d => Math.abs(d) <= 2)).toBe(true); expect(m.at).toHaveLength(20); expect(Math.max(...m.at)).toBeLessThanOrEqual(b.length - 1 - LOOK - NEXT)
    expect(m.paths.every(p => p.length === LOOK + NEXT + 1 && p[LOOK] === 0)).toBe(true); expect(m.now).toHaveLength(LOOK + 1); expect(moments(b.slice(0, 400))).toBeNull()
  })
  it('says in words what the numbers say', () => {
    const b = week(U(2014, 0, 1), 3390, i => (i < 2000 ? 100 + i / 20 : i < 2100 ? 200 - (i - 2000) : 100 + (i - 2100) / 10)), f = { name: 'X', bars: b, value: ta.from(b, x => x.c), fmt: (p: number) => p.toFixed(2) }, t = story({ ...f, pays: null, paysKnown: true }).join('\n')
    expect(t).toContain('The price is 228.90 as of December 29, 2026, the highest close ever. It is above both its 50-day and its 200-day average.'); expect(t).toMatch(/Its deepest fall was −50%, from \w+ 2021 to \w+ 2022\. It took 4\.\d years until/); expect(t).toContain('It has not paid a dividend'); expect(t).not.toContain('dividends included')
    const div: [number, number][] = Array.from({ length: 40 }, (_, k) => [U(2017, 2 + 3 * k, 1), 1]); expect(story({ ...f, pays: payer(div, b.at(-1)!.t), paysKnown: true }).join(' ')).toContain('add up to 4.00 a share, 1.7% of the price.'); expect(story({ ...f, paysKnown: false }).join(' ')).not.toContain('dividend'); expect(story({ ...f, bars: b.slice(0, 1), value: f.value.slice(0, 1), paysKnown: true })).toEqual([])
    expect([5 * DAY, DAY, 100 * DAY, 800 * DAY, 730.5 * DAY].map(lasted)).toEqual(['5 days', '1 day', '3 months', '2.2 years', '2 years'])
  })
  it('has round steps on its axes', () => { expect(steps(0, 100)).toEqual([0, 25, 50, 75, 100]); expect(steps(-3, 4, 3)).toEqual([-2.5, 0, 2.5]); expect(logSteps(900, 40000)).toEqual([1000, 2000, 5000, 10000, 20000]) })
})

describe('the whole market', () => {
  it('finds the stocks that move alike once the market is taken out', () => {
    const all = noise(1), own = noise(2), g = [noise(21), noise(22), noise(23)], days = week(U(2026, 0, 1), 260, () => 1), price = Array<number>(36).fill(100), list = price.map((_, k) => ({ s: `S${k}`, bars: [] as Bar[] }))
    for (const d of days) { const m = all() * 0.04, x = g.map(f => f() * 0.02); list.forEach((q, k) => { price[k] *= 1 + m + x[k % 3] + own() * 0.01; q.bars.push(mk(d.t, price[k])) }) }
    const r = alike(list); for (let k = 0; k < 36; k++) { const l = r.get(`S${k}`)!; expect(l).toHaveLength(6); expect(l.every(([s, v]) => +s.slice(1) % 3 === k % 3 && v > 50 && v <= 100)).toBe(true); expect(l.map(x => x[1])).toEqual(l.map(x => x[1]).sort((a, b) => b - a)) }
    // Too few companies for an average, or too few days.
    expect(alike(list.slice(0, 10)).size).toBe(0); expect(alike(list.map(q => ({ ...q, bars: q.bars.slice(0, 60) }))).size).toBe(0)
  })
  it('knows what each stock pays', () => {
    const bars = week(U(2024, 0, 1), 300, () => 50), m = market([{ s: 'A', bars, company: true, done: true, chg: 0, div: [3, 6, 9, 12].map((k): [number, number] => [bars[k * 24].t, 0.5]) }, { s: 'B', bars, company: true, done: true, chg: 0, div: [] }, { s: 'C', bars, company: true, done: true, chg: 0 }], 'X', 0)
    expect(m.marks.map(x => x.y)).toEqual([4, 0, undefined])
  })
})

describe('formulas', () => {
  it('may leave out the source of the prices', () => {
    const f = (q: string) => shortFormula(q, 'STOCK', id => ['AAPL', 'MSFT', 'BRK-B', '^GSPC', 'S', 'R'].includes(id.slice(6)))
    expect([f('aapl/msft'), f('AAPL / MSFT * 2'), f('BRK-B/AAPL'), f('AAPL - MSFT'), f('^GSPC / aapl'), f('(AAPL+MSFT)/2')]).toEqual(['STOCK:AAPL / STOCK:MSFT', 'STOCK:AAPL / STOCK:MSFT * 2', 'STOCK:BRK-B / STOCK:AAPL', 'STOCK:AAPL - STOCK:MSFT', 'STOCK:^GSPC / STOCK:AAPL', '(STOCK:AAPL + STOCK:MSFT) / 2'])
    // Unknown names, words, half a formula, and what has a source already.
    for (const q of ['AAPL', 'aapl/xyz', 'aapl/', 'BRK-B', 'AAPL-MSFT', 's/r', '24/7', 'apple and/or msft', 'STOCK:AAPL/STOCK:MSFT', '']) expect([q, f(q)]).toEqual([q, null])
  })
})

describe('the chart', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('marks dividends, and lowers older prices on request without touching the newest', async () => {
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0)); vi.stubGlobal('cancelAnimationFrame', clearTimeout)
    const S = useStore.getState(), src = { replay: S.replay, settings: S.settings }, sym = (await Promise.all(simMarket().map(async t => ((await eventsOf(t.symbol)).div.length ? t.symbol : '')))).find(Boolean)!, cell = { ...newCell(sym, '1D'), inds: [] }, r = new CellRuntime(cell, src), chart = { setBars: vi.fn(), setInds: vi.fn(), draw: vi.fn(), reset: vi.fn(), events: [] as { i: number; k: string; text: string }[] }
    await vi.waitFor(() => expect(r.bars.length).toBeGreaterThan(0), 8000); await vi.waitFor(() => expect(r.pays).toBe(true), 8000); r.attach(chart as never)
    const plain = r.raw; expect(chart.events.length).toBeGreaterThan(3); expect(chart.events.every(x => /^Dividend [\d.]+, [\d.]+%$/.test(x.text))).toBe(true)
    r.update({ ...cell, adj: true }, src); expect(r.adj).toBe(true); expect(r.raw.at(-1)!.c).toBe(plain.at(-1)!.c); expect(r.raw[0].c).toBeLessThan(plain[0].c); expect(r.raw).toHaveLength(plain.length)
    r.update({ ...cell, type: 'footprint', adj: true }, src); expect(r.adj).toBe(false); r.update({ ...cell, adj: false }, src); expect(r.raw[0].c).toBe(plain[0].c)
    r.update(cell, { ...src, settings: { ...src.settings, events: false } }); expect(chart.events).toEqual([])
  })
  it('keeps the choice in a layout', () => { const l = (adj: unknown) => cleanLayout({ cells: [{ symbol: 'SIM:ORBIT', adj }] })!.cells[0].adj; expect([l(true), l(false), l('yes'), l(undefined)]).toEqual([true, undefined, undefined, undefined]) })
})
