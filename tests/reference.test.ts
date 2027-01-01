import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { defaults, indicatorById, INDICATORS, makeCtx, projectHTF } from '../src/engine/indicators'
import * as ta from '../src/engine/ta'
import { aggregate, iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'

const fx = JSON.parse(readFileSync(new URL('./fixtures/talib.json', import.meta.url), 'utf8')) as { o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; out: Record<string, (number | null)[]> }
const bars: Bar[] = fx.c.map((c, i) => ({ t: i * 36e5, o: fx.o[i], h: fx.h[i], l: fx.l[i], c, v: fx.v[i] }))
const ctx = makeCtx(bars, { ms: 36e5 })
const run = (id: string, plot: string, p = {}) => {
  const d = indicatorById.get(id)!
  return d.calc(ctx, { ...defaults(d), ...p }).plots.find(x => x.k === plot)!.v
}

/** `warm`: bars to skip where the two libraries seed recursive averages differently. */
const cases: [string, () => Float64Array, number?, number?][] = [
  ['sma', () => run('sma', 'v')], ['ema', () => run('ema', 'v')], ['wma', () => run('wma', 'v')], ['dema', () => run('dema', 'v')], ['tema', () => run('tema', 'v')],
  ['kama', () => run('kama', 'v')], ['t3', () => run('t3', 'v')], ['lsma', () => run('lsma', 'v')], ['rsi', () => run('rsi', 'v')],
  ['macd', () => run('macd', 'line')], ['macds', () => run('macd', 'signal')], ['macdh', () => run('macd', 'hist')],
  ['bbu', () => run('bb', 'up')], ['bbl', () => run('bb', 'dn')], ['stochk', () => run('stoch', 'k')], ['stochd', () => run('stoch', 'd')],
  ['atr', () => run('atr', 'v')], ['natr', () => run('natr', 'v')], ['adx', () => run('adx', 'adx'), 250, 1e-3], ['pdi', () => run('adx', 'plus'), 250, 1e-3], ['mdi', () => run('adx', 'minus'), 250, 1e-3],
  ['cci', () => run('cci', 'v')], ['willr', () => run('willr', 'v')], ['roc', () => run('roc', 'v')], ['mom', () => run('mom', 'v')], ['uo', () => run('uo', 'v')],
  ['mfi', () => run('mfi', 'v')], ['ad', () => run('ad', 'v')], ['psar', () => run('psar', 'v'), 40],
  ['aroonup', () => run('aroon', 'up')], ['aroondn', () => run('aroon', 'dn')], ['trix', () => run('trix', 'v')], ['stdev', () => run('stdev', 'v')],
  ['chaikin', () => run('chaikin', 'v'), 80, 1e-3], ['correl', () => ta.correlation(ctx.h, ctx.v, 20)],
]
/** TA-Lib hides these until their signal line is ready; we show them as soon as they exist. */
const alignedLate = new Set(['macd', 'stochk'])
describe('matches TA-Lib', () => {
  for (const [name, f, warm = 0, tol = 1e-6] of cases) {
    it(name, () => {
      const got = f(), want = fx.out[name]
      let compared = 0
      for (let i = warm; i < want.length; i++) {
        const w = want[i]
        if (w === null) { if (!warm && !alignedLate.has(name)) expect(Number.isNaN(got[i]), `bar ${i} should be empty`).toBe(true); continue }
        compared++
        expect(Math.abs(got[i] - w), `bar ${i}: got ${got[i]}, TA-Lib ${w}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(w)))
      }
      expect(compared).toBeGreaterThan(100)
    })
  }
  it('obv (differs only by starting offset)', () => {
    const got = run('obv', 'v'), w = fx.out.obv as number[]
    for (let i = 1; i < w.length; i++) expect(got[i] - got[0] - (w[i] - w[0])).toBeCloseTo(0, 4)
  })
})

describe('every indicator', () => {
  for (const d of INDICATORS) {
    it(`${d.id} runs, aligns to bars, and handles short history`, () => {
      const out = d.calc(ctx, defaults(d))
      for (const p of out.plots) {
        expect(p.v.length).toBe(bars.length)
        expect(d.plots.some(q => q.k === p.k), `plot ${p.k} is declared`).toBe(true)
        expect(p.v.some(x => x === Infinity || x === -Infinity)).toBe(false)
      }
      for (const s of out.signals ?? []) expect(d.signals?.some(q => q.k === s.k), `signal ${s.k} is declared`).toBe(true)
      for (const k of [0, 1, 2, 30]) expect(() => d.calc(makeCtx(bars.slice(0, k), { ms: 36e5 }), defaults(d))).not.toThrow()
    })
  }
  it('has unique ids', () => expect(new Set(INDICATORS.map(d => d.id)).size).toBe(INDICATORS.length))

  // A repainting indicator would make backtests and alerts lie.
  const repaintsByDesign = new Set(['ichimoku', 'linreg', 'zigzag', 'vrvp', 'auto_sr', 'auto_tl', 'auto_patterns', 'auto_div', 'auto_smc', 'auto_fib', 'auto_avwap', 'hilo', 'range52', 'svp', 'tpo', 'pivots', 'sessions', 'fractals'])
  for (const d of INDICATORS.filter(d => !repaintsByDesign.has(d.id))) {
    it(`${d.id} never changes closed bars`, () => {
      const part = d.calc(makeCtx(bars.slice(0, 340), { ms: 36e5 }), defaults(d)), full = d.calc(ctx, defaults(d))
      for (const p of part.plots) {
        const f = full.plots.find(q => q.k === p.k)!.v
        for (let i = 0; i < 340; i++) if (!Number.isNaN(p.v[i])) expect(Math.abs(p.v[i] - f[i])).toBeLessThan(1e-6 * Math.max(1, Math.abs(f[i])))
      }
      for (const s of part.signals ?? []) expect(Array.from(full.signals!.find(q => q.k === s.k)!.at.slice(0, 340))).toEqual(Array.from(s.at))
    })
  }
  for (const id of ['auto_patterns', 'auto_div', 'auto_smc']) {
    it(`${id} signals are only raised once knowable`, () => {
      const d = indicatorById.get(id)!
      const full = d.calc(ctx, defaults(d)).signals!
      for (const s of full) for (let i = 200; i < bars.length; i++) {
        if (!s.at[i] || i % 3) continue
        const then = d.calc(makeCtx(bars.slice(0, i + 1), { ms: 36e5 }), defaults(d)).signals!.find(q => q.k === s.k)!
        expect(then.at[i], `${s.k} at ${i}`).toBe(1)
      }
    })
  }
})

describe('higher timeframe projection', () => {
  it('shows only closed higher bars when waiting', () => {
    const d = indicatorById.get('sma')!, htf = aggregate(bars, iv('4h'))
    const out = d.calc(makeCtx(htf, { ms: 4 * 36e5 }), { len: 3, src: 'close' })
    const p = projectHTF(out, htf, bars, true).plots[0].v
    // The 4h bar holding hours 40-43 closes with hour 43.
    expect(p[43]).toBeCloseTo(out.plots[0].v[10], 10)
    expect(p[42]).toBeCloseTo(out.plots[0].v[9], 10)
    const live = projectHTF(out, htf, bars, false).plots[0].v
    expect(live[40]).toBeCloseTo(out.plots[0].v[10], 10)
  })
})
