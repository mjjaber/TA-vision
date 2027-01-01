import { describe, expect, it } from 'vitest'
import { brief, promised } from '../src/engine/brief'
import { indicatorById, makeCtx, defaults } from '../src/engine/indicators'
import { findRules, RULES } from '../src/engine/rules'
import { after, ahead, band, chance, doubles, grouped, held, market, own, pace, range, ranks, standOut, trial, usual, type Stock } from '../src/engine/study'
import * as ta from '../src/engine/ta'
import type { Bar } from '../src/engine/types'

const DAY = 864e5, T0 = Date.UTC(2015, 0, 1)
function dice(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
/** A random walk whose size of moves changes slowly, with gaps and bursts of volume. */
function walk(seed: number, n: number, o: { vol?: number; drift?: number; t0?: number } = {}): Bar[] {
  const r = dice(seed), b: Bar[] = []
  let c = 100, v = 0
  for (let i = 0; i < n; i++) {
    v = 0.97 * v + 0.12 * normal(r)
    const s = (o.vol ?? 0.015) * Math.exp(v), open = c * Math.exp(s * 0.4 * normal(r)), close = open * Math.exp((o.drift ?? 0) + s * normal(r)), e = () => Math.exp(Math.abs(normal(r)) * s * 0.4)
    b.push({ t: (o.t0 ?? T0) + i * DAY, o: open, h: Math.max(open, close) * e(), l: Math.min(open, close) / e(), c: close, v: Math.round(1e6 * Math.exp(0.5 * normal(r)) * (r() < 0.05 ? 3 : 1)) })
    c = close
  }
  return b
}

describe('signals', () => {
  it('are only dated by what was known then', () => {
    // Cutting the history anywhere must not change what was found before the cut.
    for (const seed of [1, 2, 3]) {
      const b = walk(seed, 1500), full = findRules(b)
      for (const n of [400, 617, 801, 980, 1123, 1302]) {
        const cut = findRules(b.slice(0, n))
        for (const r of RULES) expect([r.id, n, cut[r.id]]).toEqual([r.id, n, full[r.id].filter(i => i < n)])
      }
    }
  })
  it('do not know a swing before it is confirmed', () => {
    // A pattern that depends on a swing confirmed by the very last bar is the hard case.
    for (let s = 60; s < 72; s++) {
      const b = walk(s, 1200), full = findRules(b), ids = RULES.filter(r => r.id.startsWith('p_')).map(r => r.id), cuts = new Set(ids.flatMap(id => full[id].flatMap(i => [i, i + 1, i + 2, i + 3])))
      for (const n of [...cuts].filter(n => n > 300 && n < 1200)) { const cut = findRules(b.slice(0, n)); for (const id of ids) expect([s, id, n, cut[id]]).toEqual([s, id, n, full[id].filter(i => i < n)]) }
    }
  }, 60000)
  it('all occur, in order and without repeats', () => {
    const seen = new Set<string>()
    for (let s = 10; s < 50; s++) { const h = findRules(walk(s, 3000)); for (const r of RULES) { const a = h[r.id]; if (a.length) seen.add(r.id); for (let i = 1; i < a.length; i++) expect(a[i]).toBeGreaterThan(a[i - 1]) } }
    // Flags need a steep, straight move that a random walk rarely makes.
    expect(RULES.map(r => r.id).filter(id => !seen.has(id) && !id.startsWith('p_flag'))).toEqual([])
  })
  it('finds a golden cross where the averages cross', () => {
    const b = walk(4, 1200), c = ta.from(b, x => x.c), a = ta.sma(c, 50), d = ta.sma(c, 200)
    for (const i of findRules(b).golden) { expect(a[i]).toBeGreaterThan(d[i]); expect(a[i - 1]).toBeLessThanOrEqual(d[i - 1]) }
  })
  it('marks them on the chart and offers them to alerts', () => {
    const b = walk(5, 900), d = indicatorById.get('auto_rules')!, x = makeCtx(b, { ms: DAY }), h = findRules(b), o = d.calc(x, { ...defaults(d), rule: 'macd_up' })
    expect(o.markers!.map(m => m.i)).toEqual(h.macd_up); expect(o.markers!.every(m => m.pos === 'below')).toBe(true)
    for (const r of RULES) expect(o.signals!.find(s => s.k === r.id)!.at.reduce((a, v) => a + v, 0)).toBe(h[r.id].length)
    expect(d.calc(x, defaults(d)).markers!.length).toBeGreaterThan(o.markers!.length)
  })
})

describe('luck', () => {
  it('knows the normal distribution', () => { for (const [t, p] of [[0, 1], [1, 0.3173], [1.96, 0.05], [3, 0.0027], [-3, 0.0027]]) expect(chance(t)).toBeCloseTo(p, 3) })
  it('counts values of one group as one', () => {
    const r = dice(1), one = Array.from({ length: 400 }, (_, i) => ({ v: 0.2 + normal(r), g: i })), copied = one.slice(0, 40).flatMap(x => Array.from({ length: 10 }, () => x))
    expect(grouped(one).t).toBeCloseTo((grouped(one).mean / (ta.stdev(Float64Array.from(one, x => x.v), 400)[399])) * 20, 1)
    // Ten copies of the same news are no better than one.
    expect(grouped(copied).t).toBeCloseTo(grouped(one.slice(0, 40)).t, 6)
  })
  it('picks few false signals out of many', () => {
    expect(standOut([0.001, 0.2, 0.9, 0.003])).toEqual([true, false, false, true]); expect(standOut([0.04, 0.5, 0.6, 0.7, 0.8])).toEqual([false, false, false, false, false]); expect(standOut([])).toEqual([])
  })
})

describe('trial', () => {
  const many = Array.from({ length: 60 }, (_, k) => ({ bars: walk(100 + k, 1500) }))
  it('buys at the next open', () => { const b = walk(6, 30); expect(after(b, 3, 5)).toBeCloseTo(b[8].c / b[4].o - 1, 12); expect(after(b, 25, 5)).toBeNaN(); expect(after([{ ...b[0] }, { ...b[1], o: 0 }], 0, 1)).toBeCloseTo(b[1].c / b[0].c - 1, 12) })
  it('finds nothing in random prices', () => {
    const t = trial(many)
    expect(t.stocks).toBe(60); expect(t.rules).toHaveLength(RULES.length); expect(t.rules.filter(r => r.ok !== 0).length).toBeLessThanOrEqual(1)
    for (const r of t.rules) if (r.n > 300) { expect(Math.abs(r.t[1])).toBeLessThan(4.5); expect(Math.abs(r.up - r.all)).toBeLessThan(8) }
  }, 30000)
  it('finds an effect that is really there, in its true direction', () => {
    // After each MACD cross the price drifts up for 20 days, and after each hammer it drifts down.
    const made = many.map(({ bars }) => { const h = findRules(bars), push = new Float64Array(bars.length + 1); for (const [id, k] of [['macd_up', 0.003], ['c_hammer', -0.004]] as const) for (const i of h[id]) for (let j = i + 1; j <= i + 20 && j < bars.length; j++) push[j] += k; let f = 1; return { hits: h, bars: bars.map((b, i) => { const g = f; f *= Math.exp(push[i]); return { ...b, o: b.o * g, h: b.h * f, l: b.l * f, c: b.c * f } }) } })
    const t = new Map(trial(made).rules.map(r => [r.id, r]))
    expect(t.get('macd_up')).toMatchObject({ ok: 2 }); expect(promised(t.get('macd_up')!)).toBe(true); expect(t.get('macd_up')!.x[1]).toBeGreaterThan(2); expect(t.get('c_hammer')).toMatchObject({ ok: 2 }); expect(promised(t.get('c_hammer')!)).toBe(false); expect(t.get('macd_up')!.up).toBeGreaterThan(t.get('macd_up')!.all + 5)
  }, 30000)
  it('does not mistake a rising market for a good signal', () => {
    const r = dice(9), news = Array.from({ length: 1500 }, () => 0.001 + 0.01 * normal(r)), up = many.map(({ bars }) => { let f = 1; return { bars: bars.map((b, i) => { const g = f; f *= Math.exp(news[i]); return { ...b, o: b.o * g, h: b.h * Math.max(f, g), l: b.l * Math.min(f, g), c: b.c * f } }) } })
    expect(trial(up).rules.filter(x => x.ok !== 0).length).toBeLessThanOrEqual(1)
  }, 30000)
  it('copes with too little history', () => { expect(trial([{ bars: walk(1, 100) }]).rules.every(r => r.n === 0 && r.ok === 0)).toBe(true); expect(trial([]).stocks).toBe(0) })
  it('compares one chart with itself', () => { const b = walk(7, 300).map((x, i) => ({ ...x, o: 100 + i, c: 100 + i + 0.5 })); expect(own(b, [10, 50, 295])).toEqual({ n: 2, up: 2, any: 100 }) })
  it('ranks by strength and looks at what followed', () => {
    const r = ranks(Array.from({ length: 60 }, (_, k) => walk(300 + k, 1500, { vol: 0.008, drift: (k - 30) * 0.00006 })))
    expect(r.months).toBeGreaterThan(30); expect(r.top[0]).toBeGreaterThan(1); expect(r.bottom[0]).toBeLessThan(-1); expect(r.top[1]).toBeGreaterThan(3)
  })
})

describe('expected range', () => {
  it('holds in about 8 of 10 cases, in calm and in wild times', () => {
    let n = 0, ok = 0
    for (let s = 0; s < 30; s++) { const b = walk(500 + s, 2000), c = ta.from(b, x => x.c), m = usual(c); for (const h of [1, 5, 20]) { const x = held(c, { daily: false, over: (i, k) => m[i] * Math.sqrt(k) }, h); n += x.n; ok += (x.n * x.pct) / 100 } }
    expect((100 * ok) / n).toBeGreaterThan(73); expect((100 * ok) / n).toBeLessThan(85)
  })
  /** 90 days of 5-minute bars: little happens within a day, much over night. */
  const days = (seed: number, n = 90, size = 78): Bar[] => { const r = dice(seed), out: Bar[] = []; let p = 100; for (let d = 0; d < n; d++) for (let k = 0; k < size; k++) { const o = k ? p : p * Math.exp(0.02 * normal(r)); p = o * Math.exp(0.001 * (k < 6 ? 3 : 1) * normal(r)); out.push({ t: T0 + d * DAY + 14.5 * 36e5 + k * 3e5, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1000 }) } return out }
  it('knows that the next bar may be tomorrow', () => {
    const n = { end: [0, 0], rest: [0, 0] }
    for (let s = 0; s < 12; s++) {
      const b = days(s), w = pace(b, 3e5)
      for (const h of [1, 5, 20]) for (let i = 800; i + h < b.length; i++) { const r = Math.log(b[i + h].c / b[i].c) / w.over(i, h), [lo, , , hi] = band(h, false), e = n[i % 78 === 77 ? 'end' : 'rest']; e[0]++; if (r >= lo && r <= hi) e[1]++ }
    }
    for (const e of [n.end, n.rest]) { expect(e[1] / e[0]).toBeGreaterThan(0.72); expect(e[1] / e[0]).toBeLessThan(0.87) }
    const b = days(1), w = pace(b, 3e5), i = b.length - 1; expect(w.over(i, 1)).toBeGreaterThan(8 * w.over(i - 30, 1)); expect(w.over(i - 77, 1)).toBeGreaterThan(1.5 * w.over(i - 30, 1))
    const a = ahead(w, 100, i, 1); expect(a[0]).toBeLessThan(98.5); expect(a[3]).toBeGreaterThan(101.5)
  })
  it('of a day only uses the days before it', () => { const b = days(4), w = pace(b, 3e5); for (const n of [3000, 4055, 5001]) for (const h of [1, 30, 100]) expect(pace(b.slice(0, n), 3e5).over(n - 1, h)).toBeCloseTo(w.over(n - 1, h), 12) })
  it('also works for a market without a closing bell, with few bars, and not for prices below zero', () => {
    const b = walk(3, 900).map((x, i) => ({ ...x, t: T0 + i * 3e5 })); expect(pace(b, 3e5).over(899, 4)).toBeCloseTo(2 * usual(ta.from(b, x => x.c))[899], 12)
    expect(pace(days(1, 3), 3e5).over(200, 1)).toBeNaN(); expect(pace([], 3e5).over(0, 1)).toBeNaN(); expect(pace(walk(3, 300).map(x => ({ ...x, c: x.c - 1e4 })), DAY).over(299, 1)).toBeNaN()
  })
  it('knows that a short day ends early', () => {
    // 80 days before Thanksgiving, then the Friday after it with 42 bars instead of 78.
    const d = Date.UTC(2026, 10, 27), r = dice(3), b: Bar[] = []; let p = 100
    for (let k = 80; k >= 0; k--) { const t = d - k * DAY; if ([0, 6].includes(new Date(t).getUTCDay()) || k === 1) continue; for (let j = 0; j < (k ? 78 : 42); j++) { const o = j ? p : p * Math.exp(0.02 * normal(r)); p = o * Math.exp(0.001 * normal(r)); b.push({ t: t + 14.5 * 36e5 + j * 3e5, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1 }) } }
    const w = pace(b, 3e5), i = b.length - 1; expect(w.over(i, 1)).toBeGreaterThan(8 * w.over(i - 1, 1)); expect(w.over(i - 2, 3)).toBeGreaterThan(8 * w.over(i - 2, 2))
    // Even if some bars are missing, and on any other day only if the source says that it is over.
    const gone = b.filter((_, k) => k < i - 9 || k > i - 6), g = pace(gone, 3e5); expect(g.over(gone.length - 1, 1)).toBeGreaterThan(8 * g.over(gone.length - 2, 1))
    const cut = b.slice(0, -42 - 20), c = ta.from(cut, x => x.c), n = cut.length - 1; expect(pace(cut, 3e5, c, true).over(n, 1)).toBeGreaterThan(8 * pace(cut, 3e5, c).over(n, 1))
  })
  it('grows with time and with the size of moves', () => {
    const a = range(100, 0.01, 1, true), b = range(100, 0.01, 20, true), c = range(100, 0.03, 20, true)
    expect(a[0]).toBeGreaterThan(b[0]); expect(b[3]).toBeGreaterThan(a[3]); expect(c[0]).toBeLessThan(b[0]); for (const x of [a, b, c]) expect([...x].sort((p, q) => p - q)).toEqual(x)
    for (const h of [1, 7, 60, 300]) expect(band(h, true)).toHaveLength(4)
  })
  it('uses only the past', () => { const c = ta.from(walk(8, 700), b => b.c), m = usual(c); for (const n of [300, 500]) expect(usual(c.slice(0, n))[n - 1]).toBeCloseTo(m[n - 1], 12); expect(usual(c)[3]).toBeNaN() })
  it('is drawn ahead of the last bar, or from an earlier one', () => {
    const b = walk(8, 700), d = indicatorById.get('auto_range')!, x = makeCtx(b, { ms: DAY }), o = d.calc(x, { steps: 20, back: 0 }).cones![0], p = d.calc(x, { steps: 10, back: 100 }).cones![0]
    expect(o.i).toBe(699); expect(o.layers[0].lo).toHaveLength(20); expect(o.layers[0].lo[19]).toBeLessThan(o.layers[1].lo[19]); expect(p).toEqual(d.calc(makeCtx(b.slice(0, 600), { ms: DAY }), { steps: 10, back: 0 }).cones![0])
    expect(d.calc(makeCtx(b.slice(0, 5), { ms: DAY }), { steps: 10, back: 0 }).cones).toBeUndefined(); expect(d.calc(x, { steps: 10, back: 5000 }).cones).toBeUndefined()
  })
})

describe('the whole market', () => {
  const list = (done: boolean): Stock[] => [...Array.from({ length: 40 }, (_, k): Stock => { const bars = walk(700 + k, 700, { drift: (k - 20) * 0.0002 }); return { s: `S${k}`, bars, sector: k % 2 ? 'Odd' : 'Even', cap: 1e9 * (k + 1), company: true, chg: (bars[699].c / bars[698].c - 1) * 100, done } }), { s: 'INDEX', bars: walk(999, 700, { drift: 0.0003 }), company: false, chg: 1.2, done }]
  const m = market(list(true), 'INDEX', T0 + 700 * DAY, { least: 20 }), by = new Map(m.marks.map(x => [x.s, x]))
  it('ranks companies from 1 to 99 and leaves the index out', () => {
    const k = m.marks.filter(x => x.k !== undefined).map(x => x.k!); expect(k).toHaveLength(40); expect(Math.min(...k)).toBe(1); expect(Math.max(...k)).toBe(99); expect(by.get('INDEX')!.k).toBeUndefined()
    const top = m.marks.filter(x => x.k! >= 90), low = m.marks.filter(x => x.k! <= 10), avg = (x: typeof top) => x.reduce((s, q) => s + q.r[3]!, 0) / x.length; expect(avg(top)).toBeGreaterThan(avg(low))
  })
  it('carries the prices it was made from', () => {
    const a = list(true).map(x => (x.s === 'S3' ? { ...x, price: 12.34, time: 777 } : x)), t = market(a, 'INDEX', T0 + 700 * DAY, { least: 20 })
    expect(t.marks.find(x => x.s === 'S3')).toMatchObject({ p: 12.34, g: a.find(x => x.s === 'S3')!.chg, t: 777 }); expect(t.marks.find(x => x.s === 'S4')!.p).toBeUndefined()
  })
  it('sums up sectors by company value', () => {
    const even = m.sectors.find(s => s.name === 'Even')!, xs = list(true).filter(q => q.sector === 'Even'); let now = 0, was = 0; for (const q of xs) { now += q.cap!; was += q.cap! / (1 + q.chg / 100) }
    expect(even.n).toBe(20); expect(even.r[0]).toBeCloseTo((now / was - 1) * 100, 1); expect(even.a50).toBeGreaterThanOrEqual(0)
  })
  it('counts how many companies take part', () => {
    const b = m.breadth, i = b.t.length - 1, above = list(true).filter(q => { const c = ta.from(q.bars, x => x.c); return q.company && q.s !== 'INDEX' && c[699] > ta.sma(c, 50)[699] }).length
    expect(b.t).toHaveLength(252); expect(b.t[i]).toBe(T0 + 699 * DAY); expect(b.a50[i]).toBeCloseTo((100 * above) / 40, 1); expect(b.hi[i]).toBe(list(true).filter(q => q.company && q.bars[699].c === Math.max(...q.bars.slice(-252).map(x => x.c))).length)
  })
  it('keeps the unfinished day out of the test, but shows its signals', () => {
    const open = market(list(false), 'INDEX', T0 + 700 * DAY, { least: 20 })
    expect(m.open).toBe(false); expect(open.open).toBe(true); expect(open.trial.to).toBe(m.trial.to - DAY); expect(open.marks.map(x => x.sig)).toEqual(m.marks.map(x => x.sig)); expect(JSON.parse(JSON.stringify(open)).marks).toHaveLength(41)
  })
  it('is told in plain sentences', () => {
    const q = new Map(list(true).map(x => [x.s, { price: x.bars[699].c, chg: x.chg, name: x.s === 'INDEX' ? 'Test Index' : x.s }])), say = (chg: number, all?: number) => brief(m, s => { const p = q.get(s); return p && { ...p, chg: s === 'INDEX' ? chg : all ?? p.chg } }, 'INDEX', p => p.toFixed(2))
    expect(say(1.2, 1).title).toBe('Stocks rose, and most took part'); expect(say(1.2, -1).title).toBe('The index rose, but most stocks fell'); expect(say(-1, -1).title).toBe('Stocks fell, and most took part'); expect(say(0.02, 1).title).toBe('The index stood still while most stocks rose'); expect(say(NaN, 1).title).toBe('Most stocks rose')
    const t = say(1.2, 1).lines; expect(t[0]).toMatch(/^On \w+day, November 30, the Test Index rose 1\.20% to \d+\.\d\d, .+ 100% of the 40 companies rose\.$/); expect(t.join(' ')).not.toMatch(/NaN|undefined|Infinity/)
    expect(brief({ ...m, open: true }, s => q.get(s), 'INDEX', String).lines[0]).toMatch(/^So far on/)
  })
  it('counts a company with two kinds of shares once', () => {
    const two = list(true).map((x, k) => ({ ...x, name: k === 7 || k === 9 ? 'Twin, Inc.' : x.s, traded: k })), t = market(two, 'INDEX', T0 + 700 * DAY, { least: 20 }), odd = t.sectors.find(s => s.name === 'Odd')!
    expect([...doubles(two)]).toEqual(['S7']); expect(odd.n).toBe(19); expect(t.trial.stocks).toBe(39); expect(t.marks.filter(x => x.c)).toHaveLength(39)
    const twin = t.marks.find(x => x.s === 'S7')!; expect(twin.c).toBeUndefined(); expect(twin.k).toBeGreaterThan(0)
  })
  it('has every company in the figures of the day, however new it is', () => {
    const bars = walk(5, 700).slice(-12), t = market([...list(true), { s: 'NEW', bars, sector: 'Odd', cap: 9e12, company: true, chg: -9, done: true }], 'INDEX', T0 + 700 * DAY, { least: 20 }), odd = t.sectors.find(s => s.name === 'Odd')!, x = t.marks.find(q => q.s === 'NEW')!
    expect(odd.n).toBe(21); expect(odd.r[0]).toBeLessThan(-7); expect(x).toMatchObject({ c: 1, a: [null, null], u: null, z: null, sig: [] }); expect(x.k).toBeUndefined(); expect(x.r.slice(1)).toEqual([null, null, null]); expect(t.trial.stocks).toBe(40)
    for (let n = 2; n < 300; n += 7) expect(JSON.stringify(market([{ s: 'NEW', bars: walk(5, n), company: true, chg: 1, done: true }], 'X', 1))).not.toMatch(/Infinity/)
  })
  it('does not mix two days after a collection that broke off', () => {
    const at = (n: number, index: boolean) => { const a = list(true).map((x, k) => ((x.s === 'INDEX' ? index : k < n) ? { ...x, chg: -2, done: false } : { ...x, bars: x.bars.slice(0, -1), chg: 3 })), q = new Map(a.map(x => [x.s, { price: 50, chg: x.chg }])), m = market(a, 'INDEX', T0 + 700 * DAY, { least: 10 }); return { m, b: brief(m, s => q.get(s), 'INDEX', String) } }
    // Only 15 of 40 companies have the new day: all of it stays about the day before.
    const few = at(15, false); expect(few.m.day).toBe(T0 + 698 * DAY); expect(few.m.open).toBe(false); expect(few.m.marks.filter(x => x.late)).toHaveLength(15); expect(few.m.sectors.every(s => s.r[0]! > 0)).toBe(true); expect(few.m.breadth.t.at(-1)).toBe(few.m.day)
    expect(few.b.title).toBe('Stocks rose, and most took part'); expect(few.b.lines[0]).toMatch(/^On .+, the INDEX rose 3\.00% to 50.+ 100% of the 25 companies rose\.$/); expect(few.b.lines[1]).toMatch(/^Newer prices are still coming in, so far for 15 of 40 companies\./); expect(few.b.lines.join(' ')).not.toMatch(/no newer price|^Only/)
    // The index is collected first. It is ahead then, and not late.
    const lead = at(0, true).b.lines; expect(lead[0]).not.toMatch(/INDEX/); expect(lead.join(' ')).toMatch(/Newer prices are still coming in\. They/)
    // Most have it, but the index does not. Then nothing is said about the index.
    const most = at(30, false), all = most.b.lines.join(' '); expect(most.m.day).toBe(T0 + 699 * DAY); expect(most.m.open).toBe(true); expect(most.m.sectors.every(s => s.r[0]! < 0)).toBe(true)
    expect(most.b.title).toBe('Most stocks are falling'); expect(most.b.lines[0]).toMatch(/^So far on .+, 0% of the 30 companies are up\. There is no newer price for the INDEX yet\.$/); expect(all).not.toMatch(/INDEX (rose|fell|is up)|The index is|trading days/)
  })
  it('gets by with almost nothing', () => { const e = market([], 'INDEX', 1); expect(e.marks).toEqual([]); expect(brief(e, () => undefined, 'INDEX', String).lines).toEqual([]) })
})
