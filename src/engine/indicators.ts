import * as ta from './ta'
import { candlePatterns, chartPatterns, divergences, dominantLeg, fairValueGaps, FIB_LEVELS, levels, lineAt, marketStructure, pivots, ratingLabel, technicalRating, trendlines, ultimate, zigzag } from './auto'
import { bucketStart, DAY, iv } from './intervals'
import { findRules, ruleById, RULES } from './rules'
import { changeSince } from './since'
import { ahead, pace } from './study'
import { buyVol, niceStep, timeProfile, volumeProfile } from './profile'
import type { Arr, Bar, CalcCtx, Fill, IndicatorDef, IndicatorOutput, Marker, ParamDef, Params, Profile, Seg, Signal, ZoneBox } from './types'

/** Categorical slots, validated for colour-vision deficiency on both themes in this order. */
export const C = {
  blue: '#338ced', orange: '#e76624', aqua: '#00a888', yellow: '#d28e05',
  pink: '#e24d8b', green: '#0aac23', violet: '#9887ef', red: '#eb6263', gray: '#8b8d93',
}
const SERIES = [C.blue, C.orange, C.aqua, C.yellow, C.pink, C.green, C.violet, C.red]
export const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1, 7), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}

const int = (k: string, label: string, def: number, min = 1, max = 1000): ParamDef => ({ k, label, type: 'int', def, min, max, step: 1 })
const flt = (k: string, label: string, def: number, min = 0, max = 100, step = 0.1): ParamDef => ({ k, label, type: 'float', def, min, max, step })
const bool = (k: string, label: string, def = true): ParamDef => ({ k, label, type: 'bool', def })
const src = (def = 'close'): ParamDef => ({ k: 'src', label: 'Source', type: 'source', def })
const sel = (k: string, label: string, def: string, options: string[]): ParamDef => ({ k, label, type: 'select', def, options: options.map(v => ({ v, label: v })) })
const MA_TYPES = ['SMA', 'EMA', 'WMA', 'RMA', 'HMA', 'DEMA', 'TEMA', 'VWMA']

const N = (p: Params, k: string) => p[k] as number
const S = (p: Params, k: string) => p[k] as string
const B = (p: Params, k: string) => p[k] as boolean
const X = (x: CalcCtx, p: Params) => x.src(S(p, 'src'))
const one = (v: Arr, extra: Partial<IndicatorOutput> = {}): IndicatorOutput => ({ plots: [{ k: 'v', v }], ...extra })

const list: IndicatorDef[] = []
const add = (d: IndicatorDef) => { list.push(d) }

/** Single line moving average. */
const avg = (id: string, name: string, short: string, len: number, color: string, f: (x: CalcCtx, a: Arr, p: Params) => Arr, desc: string, params: ParamDef[] = []) =>
  add({
    id, name, short, group: 'Moving averages', desc, overlay: true, params: [int('len', 'Length', len), src(), ...params],
    plots: [{ k: 'v', label: short, color }], signals: [{ k: 'up', label: 'Price crosses above' }, { k: 'dn', label: 'Price crosses below' }],
    calc(x, p) { const v = f(x, X(x, p), p); return one(v, { signals: cross(x.c, v) }) },
  })

const cross = (a: Arr, b: Arr | number, up = 'Price crosses above', dn = 'Price crosses below'): Signal[] => {
  const r = ta.crosses(a, b)
  return [{ k: 'up', label: up, at: r.up }, { k: 'dn', label: dn, at: r.down }]
}
const at = (n: number, idx: number[]) => { const r = new Uint8Array(n); for (const i of idx) if (i >= 0 && i < n) r[i] = 1; return r }
const bands = (v: { mid: Arr; up: Arr; dn: Arr }, color: string): Pick<IndicatorOutput, 'plots' | 'fills'> => ({
  plots: [{ k: 'mid', v: v.mid }, { k: 'up', v: v.up }, { k: 'dn', v: v.dn }], fills: [{ a: 'up', b: 'dn', color: alpha(color, 0.06) }],
})
const signed = (x: CalcCtx, a: Arr) => Array.from(a, (v, i) => {
  const rising = i ? v >= a[i - 1] : true
  return v >= 0 ? alpha(x.up, rising ? 0.9 : 0.45) : alpha(x.down, rising ? 0.45 : 0.9)
})

/* ================================================================= Moving averages */
avg('sma', 'Simple Moving Average', 'SMA', 20, C.blue, (_x, a, p) => ta.sma(a, N(p, 'len')), 'Plain average of the last N values.')
avg('ema', 'Exponential Moving Average', 'EMA', 20, C.orange, (_x, a, p) => ta.ema(a, N(p, 'len')), 'Average weighted toward recent values.')
avg('wma', 'Weighted Moving Average', 'WMA', 20, C.aqua, (_x, a, p) => ta.wma(a, N(p, 'len')), 'Linearly weighted average.')
avg('rma', "Wilder's Smoothed MA", 'RMA', 20, C.yellow, (_x, a, p) => ta.rma(a, N(p, 'len')), 'The smoothing used inside RSI and ATR.')
avg('hma', 'Hull Moving Average', 'HMA', 20, C.pink, (_x, a, p) => ta.hma(a, N(p, 'len')), 'Very low lag while staying smooth.')
avg('dema', 'Double EMA', 'DEMA', 20, C.violet, (_x, a, p) => ta.dema(a, N(p, 'len')), 'EMA with one layer of lag removed.')
avg('tema', 'Triple EMA', 'TEMA', 20, C.green, (_x, a, p) => ta.tema(a, N(p, 'len')), 'EMA with two layers of lag removed.')
avg('vwma', 'Volume Weighted MA', 'VWMA', 20, C.blue, (x, a, p) => ta.vwma(a, x.v, N(p, 'len')), 'Average weighted by volume.')
avg('alma', 'Arnaud Legoux MA', 'ALMA', 9, C.orange, (_x, a, p) => ta.alma(a, N(p, 'len'), N(p, 'off'), N(p, 'sig')), 'Gaussian-weighted average.', [flt('off', 'Offset', 0.85, 0, 1, 0.05), flt('sig', 'Sigma', 6, 1, 20, 1)])
avg('kama', "Kaufman's Adaptive MA", 'KAMA', 10, C.aqua, (_x, a, p) => ta.kama(a, N(p, 'len'), N(p, 'fast'), N(p, 'slow')), 'Speeds up in trends and flattens in noise.', [int('fast', 'Fast', 2), int('slow', 'Slow', 30)])
avg('lsma', 'Least Squares MA', 'LSMA', 25, C.yellow, (_x, a, p) => ta.linreg(a, N(p, 'len')).value, 'End point of a rolling regression line.')
avg('zlema', 'Zero Lag EMA', 'ZLEMA', 20, C.pink, (_x, a, p) => ta.zlema(a, N(p, 'len')), 'EMA of de-lagged price.')
avg('t3', 'Tillson T3', 'T3', 8, C.violet, (_x, a, p) => ta.t3(a, N(p, 'len'), N(p, 'b')), 'Six-pass smoothed average.', [flt('b', 'Volume factor', 0.7, 0, 1, 0.05)])
avg('mcginley', 'McGinley Dynamic', 'McGinley', 14, C.green, (_x, a, p) => ta.mcginley(a, N(p, 'len')), 'Average that adjusts to market speed.')

add({
  id: 'macross', name: 'Moving Average Cross', short: 'MA Cross', group: 'Moving averages', overlay: true, desc: 'Two averages with golden and death cross markers and alerts.',
  params: [sel('type', 'Type', 'EMA', MA_TYPES), int('fast', 'Fast', 50), int('slow', 'Slow', 200), src()],
  plots: [{ k: 'fast', label: 'Fast', color: C.blue }, { k: 'slow', label: 'Slow', color: C.orange }],
  signals: [{ k: 'up', label: 'Golden cross' }, { k: 'dn', label: 'Death cross' }],
  calc(x, p) {
    const a = ta.ma(S(p, 'type'), X(x, p), N(p, 'fast'), x.v), b = ta.ma(S(p, 'type'), X(x, p), N(p, 'slow'), x.v)
    const r = ta.crosses(a, b)
    const markers: Marker[] = []
    for (let i = 0; i < x.n; i++) {
      if (r.up[i]) markers.push({ i, pos: 'below', shape: 'up', color: x.up, text: 'Cross up' })
      if (r.down[i]) markers.push({ i, pos: 'above', shape: 'down', color: x.down, text: 'Cross down' })
    }
    return { plots: [{ k: 'fast', v: a }, { k: 'slow', v: b }], fills: [{ a: 'fast', b: 'slow', color: alpha(x.up, 0.1), color2: alpha(x.down, 0.1) }], markers, signals: [{ k: 'up', label: 'Golden cross', at: r.up }, { k: 'dn', label: 'Death cross', at: r.down }] }
  },
})
add({
  id: 'ribbon', name: 'Moving Average Ribbon', short: 'Ribbon', group: 'Moving averages', overlay: true, desc: 'Eight evenly spaced averages that fan out in trends.',
  params: [sel('type', 'Type', 'EMA', MA_TYPES), int('start', 'First length', 20), int('inc', 'Step', 5), src()],
  plots: Array.from({ length: 8 }, (_, i) => ({ k: `m${i}`, label: `MA ${i + 1}`, color: SERIES[i], width: 1 })),
  calc: (x, p) => ({ plots: Array.from({ length: 8 }, (_, i) => ({ k: `m${i}`, v: ta.ma(S(p, 'type'), X(x, p), N(p, 'start') + i * N(p, 'inc'), x.v) })) }),
})
add({
  id: 'gmma', name: 'Guppy Multiple MA', short: 'GMMA', group: 'Moving averages', overlay: true, desc: 'Six short and six long EMAs: traders versus investors.', params: [src()],
  plots: [3, 5, 8, 10, 12, 15, 30, 35, 40, 45, 50, 60].map((l, i) => ({ k: `e${l}`, label: `EMA ${l}`, color: i < 6 ? C.aqua : C.orange, width: 1 })),
  calc: (x, p) => ({ plots: [3, 5, 8, 10, 12, 15, 30, 35, 40, 45, 50, 60].map(l => ({ k: `e${l}`, v: ta.ema(X(x, p), l) })) }),
})
add({
  id: 'alligator', name: 'Williams Alligator', short: 'Alligator', group: 'Moving averages', overlay: true, desc: 'Three shifted smoothed averages: jaw, teeth and lips.', params: [int('jaw', 'Jaw', 13), int('teeth', 'Teeth', 8), int('lips', 'Lips', 5)],
  plots: [{ k: 'jaw', label: 'Jaw', color: C.blue }, { k: 'teeth', label: 'Teeth', color: C.red }, { k: 'lips', label: 'Lips', color: C.green }],
  calc: (x, p) => ({ plots: [{ k: 'jaw', v: ta.shift(ta.rma(x.hl2, N(p, 'jaw')), 8) }, { k: 'teeth', v: ta.shift(ta.rma(x.hl2, N(p, 'teeth')), 5) }, { k: 'lips', v: ta.shift(ta.rma(x.hl2, N(p, 'lips')), 3) }] }),
})

/* ================================================================= Trend */
add({
  id: 'supertrend', name: 'Supertrend', short: 'Supertrend', group: 'Trend', overlay: true, desc: 'ATR trailing line that flips sides with the trend.',
  params: [int('len', 'ATR length', 10), flt('mult', 'Multiplier', 3)], plots: [{ k: 'v', label: 'Supertrend', color: C.aqua, width: 2 }],
  signals: [{ k: 'up', label: 'Flips to uptrend' }, { k: 'dn', label: 'Flips to downtrend' }],
  calc(x, p) {
    const { line, dir } = ta.supertrend(x.h, x.l, x.c, N(p, 'len'), N(p, 'mult'))
    const up: number[] = [], dn: number[] = []
    const markers: Marker[] = []
    for (let i = 1; i < x.n; i++) {
      if (dir[i] === 1 && dir[i - 1] === -1) { up.push(i); markers.push({ i, pos: 'at', price: line[i], shape: 'up', color: x.up, text: 'Buy' }) }
      if (dir[i] === -1 && dir[i - 1] === 1) { dn.push(i); markers.push({ i, pos: 'at', price: line[i], shape: 'down', color: x.down, text: 'Sell' }) }
    }
    return { plots: [{ k: 'v', v: line, colors: Array.from(dir, d => (d === 1 ? x.up : x.down)), split: true }], fills: [{ a: 'close', b: 'v', color: alpha(x.up, 0.07), color2: alpha(x.down, 0.07) }], markers, signals: [{ k: 'up', label: 'Flips to uptrend', at: at(x.n, up) }, { k: 'dn', label: 'Flips to downtrend', at: at(x.n, dn) }] }
  },
})
add({
  id: 'ichimoku', name: 'Ichimoku Cloud', short: 'Ichimoku', group: 'Trend', overlay: true, desc: 'Conversion, base, leading cloud and lagging span.',
  params: [int('conv', 'Conversion', 9), int('base', 'Base', 26), int('span', 'Span B', 52), int('disp', 'Displacement', 26)],
  plots: [{ k: 'conv', label: 'Conversion', color: C.blue }, { k: 'base', label: 'Base', color: C.red }, { k: 'a', label: 'Lead A', color: C.green, width: 1 }, { k: 'b', label: 'Lead B', color: C.orange, width: 1 }, { k: 'lag', label: 'Lagging', color: C.gray, width: 1 }],
  signals: [{ k: 'up', label: 'Conversion crosses above base' }, { k: 'dn', label: 'Conversion crosses below base' }],
  calc(x, p) {
    const don = (l: number) => ta.zip(ta.highest(x.h, l), ta.lowest(x.l, l), (a, b) => (a + b) / 2)
    const t = don(N(p, 'conv')), k = don(N(p, 'base')), d = N(p, 'disp') - 1
    const a = ta.shift(ta.zip(t, k, (m, n) => (m + n) / 2), d), b = ta.shift(don(N(p, 'span')), d)
    return { plots: [{ k: 'conv', v: t }, { k: 'base', v: k }, { k: 'a', v: a }, { k: 'b', v: b }, { k: 'lag', v: ta.shift(x.c, -d) }], fills: [{ a: 'a', b: 'b', color: alpha(x.up, 0.12), color2: alpha(x.down, 0.12) }], signals: cross(t, k, 'Conversion crosses above base', 'Conversion crosses below base') }
  },
})
add({
  id: 'psar', name: 'Parabolic SAR', short: 'SAR', group: 'Trend', overlay: true, desc: 'Accelerating stop-and-reverse dots.', params: [flt('start', 'Start', 0.02, 0.001, 1, 0.01), flt('inc', 'Increment', 0.02, 0.001, 1, 0.01), flt('max', 'Maximum', 0.2, 0.01, 1, 0.05)],
  plots: [{ k: 'v', label: 'SAR', color: C.blue, type: 'dots', width: 2 }], signals: [{ k: 'up', label: 'Flips up' }, { k: 'dn', label: 'Flips down' }],
  calc(x, p) {
    const { sar, dir } = ta.psar(x.h, x.l, N(p, 'start'), N(p, 'inc'), N(p, 'max'))
    const f = (d: number) => at(x.n, Array.from(dir, (v, i) => (i > 1 && v === d && dir[i - 1] === -d ? i : -1)))
    return one(sar, { signals: [{ k: 'up', label: 'Flips up', at: f(1) }, { k: 'dn', label: 'Flips down', at: f(-1) }] })
  },
})
add({
  id: 'adx', name: 'ADX / Directional Movement', short: 'ADX', group: 'Trend', overlay: false, desc: 'Trend strength with +DI and -DI.', params: [int('len', 'DI length', 14), int('smooth', 'ADX smoothing', 14)],
  plots: [{ k: 'adx', label: 'ADX', color: C.yellow, width: 2 }, { k: 'plus', label: '+DI', color: C.aqua }, { k: 'minus', label: '-DI', color: C.red }],
  signals: [{ k: 'up', label: '+DI crosses above -DI' }, { k: 'dn', label: '+DI crosses below -DI' }, { k: 'strong', label: 'ADX rises above 25' }],
  calc(x, p) {
    const d = ta.dmi(x.h, x.l, x.c, N(p, 'len'), N(p, 'smooth'))
    return { plots: [{ k: 'adx', v: d.adx }, { k: 'plus', v: d.plus }, { k: 'minus', v: d.minus }], hlines: [{ v: 25 }], signals: [...cross(d.plus, d.minus, '+DI crosses above -DI', '+DI crosses below -DI'), { k: 'strong', label: 'ADX rises above 25', at: ta.crosses(d.adx, 25).up }] }
  },
})
add({
  id: 'aroon', name: 'Aroon', short: 'Aroon', group: 'Trend', overlay: false, desc: 'How recently the high and low of the window occurred.', params: [int('len', 'Length', 14)], signals: [{ k: 'up', label: 'Aroon up crosses above' }, { k: 'dn', label: 'Aroon up crosses below' }],
  plots: [{ k: 'up', label: 'Up', color: C.aqua }, { k: 'dn', label: 'Down', color: C.red }, { k: 'osc', label: 'Oscillator', color: C.gray, type: 'none' }],
  calc(x, p) {
    const l = N(p, 'len')
    const u = ta.map(ta.highestIdx(x.h, l + 1), (v, i) => 100 * (1 - (i - v) / l)), d = ta.map(ta.lowestIdx(x.l, l + 1), (v, i) => 100 * (1 - (i - v) / l))
    return { plots: [{ k: 'up', v: u }, { k: 'dn', v: d }, { k: 'osc', v: ta.sub(u, d) }], range: [0, 100], hlines: [{ v: 50 }], signals: cross(u, d, 'Aroon up crosses above', 'Aroon up crosses below') }
  },
})
add({
  id: 'vortex', name: 'Vortex', short: 'Vortex', group: 'Trend', overlay: false, desc: 'Positive and negative trend movement.', params: [int('len', 'Length', 14)], signals: [{ k: 'up', label: 'VI+ crosses above' }, { k: 'dn', label: 'VI+ crosses below' }],
  plots: [{ k: 'p', label: 'VI+', color: C.aqua }, { k: 'm', label: 'VI-', color: C.red }],
  calc(x, p) {
    const l = N(p, 'len')
    const tr = ta.trueRange(x.h, x.l, x.c); tr[0] = NaN
    const a = ta.sum(ta.map(x.h, (h, i) => (i ? Math.abs(h - x.l[i - 1]) : NaN)), l), b = ta.sum(ta.map(x.l, (v, i) => (i ? Math.abs(v - x.h[i - 1]) : NaN)), l), t = ta.sum(tr, l)
    const u = ta.zip(a, t, (m, n) => m / n), d = ta.zip(b, t, (m, n) => m / n)
    return { plots: [{ k: 'p', v: u }, { k: 'm', v: d }], hlines: [{ v: 1 }], signals: cross(u, d, 'VI+ crosses above', 'VI+ crosses below') }
  },
})
const band3 = (color: string) => [{ k: 'mid', label: 'Basis', color, width: 1 }, { k: 'up', label: 'Upper', color, width: 1 }, { k: 'dn', label: 'Lower', color, width: 1 }]
const bandSignals = [{ k: 'up', label: 'Close crosses above upper band' }, { k: 'dn', label: 'Close crosses below lower band' }]
const bandOut = (x: CalcCtx, v: { mid: Arr; up: Arr; dn: Arr }, color: string): IndicatorOutput => ({ ...bands(v, color), signals: [{ ...bandSignals[0], at: ta.crosses(x.c, v.up).up }, { ...bandSignals[1], at: ta.crosses(x.c, v.dn).down }] })
add({
  id: 'donchian', name: 'Donchian Channel', short: 'Donchian', group: 'Trend', overlay: true, desc: 'Highest high and lowest low of N bars.', params: [int('len', 'Length', 20)], plots: band3(C.blue),
  signals: [{ k: 'up', label: 'New channel high' }, { k: 'dn', label: 'New channel low' }],
  calc(x, p) {
    const u = ta.highest(x.h, N(p, 'len')), d = ta.lowest(x.l, N(p, 'len'))
    return { ...bands({ mid: ta.zip(u, d, (a, b) => (a + b) / 2), up: u, dn: d }, C.blue), signals: [{ k: 'up', label: 'New channel high', at: at(x.n, Array.from(x.h, (h, i) => (i && h > u[i - 1] ? i : -1))) }, { k: 'dn', label: 'New channel low', at: at(x.n, Array.from(x.l, (l, i) => (i && l < d[i - 1] ? i : -1))) }] }
  },
})
add({
  id: 'prior', name: 'Previous High & Low', short: 'Previous', group: 'Trend', overlay: true, desc: 'Highest high and lowest low of the N bars before this one, so a close can be above or below them.', params: [int('len', 'Length (0 for all loaded bars)', 20, 0, 2600)], plots: [{ k: 'up', label: 'High', color: C.green, width: 1 }, { k: 'dn', label: 'Low', color: C.red, width: 1 }],
  calc(x, p) {
    const l = N(p, 'len')
    if (!l) { let hi = -Infinity, lo = Infinity; const run = (a: Arr, f: (v: number) => number) => ta.map(a, f); return { plots: [{ k: 'up', v: ta.shift(run(x.h, v => (hi = Math.max(hi, v))), 1) }, { k: 'dn', v: ta.shift(run(x.l, v => (lo = Math.min(lo, v))), 1) }] } }
    return { plots: [{ k: 'up', v: ta.shift(ta.highest(x.h, l), 1) }, { k: 'dn', v: ta.shift(ta.lowest(x.l, l), 1) }] }
  },
})
add({
  id: 'zigzag', name: 'ZigZag', short: 'ZigZag', group: 'Trend', overlay: true, desc: 'Swing legs filtered by ATR, with move size and bar count.', params: [flt('mult', 'Reversal (ATR)', 4, 0.5, 30, 0.5), bool('labels', 'Show labels')], plots: [{ k: 'v', label: 'ZigZag', color: C.blue, type: 'none' }], heavy: true,
  calc(x, p) {
    const { pts, forming } = zigzag(x.h, x.l, x.c, N(p, 'mult'))
    const z = forming ? [...pts, forming] : pts
    const segs: Seg[] = [], markers: Marker[] = []
    for (let i = 1; i < z.length; i++) {
      const a = z[i - 1], b = z[i]
      segs.push({ i1: a.i, p1: a.p, i2: b.i, p2: b.p, color: C.blue, width: 1.5, dash: b === forming ? [4, 3] : undefined })
      if (B(p, 'labels')) markers.push({ i: b.i, pos: b.k === 1 ? 'above' : 'below', shape: 'none', color: b.k === 1 ? x.up : x.down, text: `${((b.p / a.p - 1) * 100).toFixed(1)}%` })
    }
    return { plots: [], segs, markers }
  },
})
add({
  id: 'fractals', name: 'Williams Fractals', short: 'Fractals', group: 'Trend', overlay: true, desc: 'Local highs and lows confirmed by N bars each side.', params: [int('len', 'Bars each side', 2, 1, 50)], plots: [],
  calc: (x, p) => ({ plots: [], markers: pivots(x.h, x.l, N(p, 'len')).map(q => ({ i: q.i, pos: q.k === 1 ? 'above' as const : 'below' as const, shape: q.k === 1 ? 'up' as const : 'down' as const, color: q.k === 1 ? x.up : x.down, size: 4 })) }),
})
add({
  id: 'linreg', name: 'Linear Regression Channel', short: 'LinReg', group: 'Trend', overlay: true, desc: 'Regression line of the last N bars with deviation bands and fit quality.', params: [int('len', 'Length', 100, 5, 5000), flt('dev', 'Deviations', 2), src()], plots: [],
  calc(x, p) {
    const len = Math.min(N(p, 'len'), x.n), a = X(x, p), s = x.n - len
    if (len < 3) return { plots: [] }
    const r = ta.linreg(a, len), e = x.n - 1
    const m = r.slope[e], y2 = r.value[e], y1 = y2 - m * (len - 1)
    let sd = 0
    for (let i = s; i < x.n; i++) sd += (a[i] - (y1 + m * (i - s))) ** 2
    sd = Math.sqrt(sd / len) * N(p, 'dev')
    const col = m >= 0 ? x.up : x.down
    const g = (d: number, dash?: number[], text?: string): Seg => ({ i1: s, p1: y1 + d, i2: e, p2: y2 + d, color: col, width: d ? 1 : 1.5, dash, extend: 'right', text })
    return { plots: [], segs: [g(0, [5, 4]), g(sd), g(-sd, undefined, `R² ${r.r2[e].toFixed(2)}`)] }
  },
})
add({
  id: 'chandelier', name: 'Chandelier Exit', short: 'Chandelier', group: 'Trend', overlay: true, desc: 'ATR trailing stop from the highest high or lowest low.', params: [int('len', 'Length', 22), flt('mult', 'Multiplier', 3)], plots: [{ k: 'v', label: 'Stop', color: C.aqua, width: 2 }], signals: [{ k: 'up', label: 'Flips long' }, { k: 'dn', label: 'Flips short' }],
  calc(x, p) {
    const l = N(p, 'len'), a = ta.atr(x.h, x.l, x.c, l), hh = ta.highest(x.h, l), ll = ta.lowest(x.l, l), v = ta.arr(x.n), col: (string | null)[] = [], up: number[] = [], dn: number[] = []
    let d = 1, ls = NaN, ss = NaN
    for (let i = 0; i < x.n; i++) {
      const L = hh[i] - N(p, 'mult') * a[i], Z = ll[i] + N(p, 'mult') * a[i]
      const pl = ls, ps = ss
      ls = i && x.c[i - 1] > pl ? Math.max(L, pl) : L
      ss = i && x.c[i - 1] < ps ? Math.min(Z, ps) : Z
      const nd = x.c[i] > ps ? 1 : x.c[i] < pl ? -1 : d
      if (nd !== d) (nd === 1 ? up : dn).push(i)
      d = nd
      v[i] = d === 1 ? ls : ss
      col.push(d === 1 ? x.up : x.down)
    }
    return { plots: [{ k: 'v', v, colors: col, split: true }], signals: [{ k: 'up', label: 'Flips long', at: at(x.n, up) }, { k: 'dn', label: 'Flips short', at: at(x.n, dn) }] }
  },
})
add({
  id: 'ckstop', name: 'Chande Kroll Stop', short: 'CK Stop', group: 'Trend', overlay: true, desc: 'Two-stage ATR stop lines.', params: [int('p', 'ATR length', 10), flt('x', 'Multiplier', 1), int('q', 'Stop length', 9)], plots: [{ k: 'l', label: 'Long stop', color: C.aqua }, { k: 's', label: 'Short stop', color: C.red }],
  calc(x, p) {
    const a = ta.atr(x.h, x.l, x.c, N(p, 'p'))
    const hs = ta.zip(ta.highest(x.h, N(p, 'p')), a, (h, v) => h - N(p, 'x') * v), ls = ta.zip(ta.lowest(x.l, N(p, 'p')), a, (h, v) => h + N(p, 'x') * v)
    return { plots: [{ k: 's', v: ta.highest(hs, N(p, 'q')) }, { k: 'l', v: ta.lowest(ls, N(p, 'q')) }] }
  },
})
add({
  id: 'mass', name: 'Mass Index', short: 'Mass', group: 'Trend', overlay: false, desc: 'Range expansion that can precede reversals.', params: [int('len', 'Length', 25)], plots: [{ k: 'v', label: 'Mass', color: C.blue }],
  calc(x, p) { const r = ta.sub(x.h, x.l), e = ta.ema(r, 9); return one(ta.sum(ta.zip(e, ta.ema(e, 9), (a, b) => a / b), N(p, 'len')), { hlines: [{ v: 27 }, { v: 26.5 }] }) },
})
add({
  id: 'chop', name: 'Choppiness Index', short: 'CHOP', group: 'Trend', overlay: false, desc: 'High values mean range, low values mean trend.', params: [int('len', 'Length', 14, 2)], plots: [{ k: 'v', label: 'CHOP', color: C.violet }],
  calc(x, p) {
    const l = N(p, 'len'), s = ta.sum(ta.trueRange(x.h, x.l, x.c), l), hh = ta.highest(x.h, l), ll = ta.lowest(x.l, l)
    return one(ta.map(s, (v, i) => (100 * Math.log10(v / (hh[i] - ll[i]))) / Math.log10(l)), { range: [0, 100], hlines: [{ v: 61.8 }, { v: 38.2 }], fills: [{ a: 61.8, b: 38.2, color: alpha(C.violet, 0.07) }] })
  },
})

/* ================================================================= Momentum */
const zone = (hi: number, lo: number, color: string): Pick<IndicatorOutput, 'hlines' | 'fills'> => ({ hlines: [{ v: hi }, { v: lo }], fills: [{ a: hi, b: lo, color: alpha(color, 0.06) }] })
add({
  id: 'rsi', name: 'Relative Strength Index', short: 'RSI', group: 'Momentum', overlay: false, desc: "Wilder's momentum oscillator with optional smoothing and automatic divergence lines.",
  params: [int('len', 'Length', 14), src(), int('ma', 'Smoothing', 14), bool('div', 'Mark divergences', false)], plots: [{ k: 'v', label: 'RSI', color: C.violet }, { k: 'ma', label: 'Average', color: C.yellow, width: 1 }],
  signals: [{ k: 'ob', label: 'Crosses above 70' }, { k: 'os', label: 'Crosses below 30' }, { k: 'mid', label: 'Crosses above 50' }, { k: 'midd', label: 'Crosses below 50' }],
  calc(x, p) {
    const v = ta.rsi(X(x, p), N(p, 'len'))
    const segs: Seg[] = B(p, 'div') ? divergences(x.h, x.l, v, 'RSI').map(d => ({ i1: d.i1, p1: d.o1, i2: d.i2, p2: d.o2, color: d.bias === 1 ? x.up : x.down, width: 2, dash: d.hidden ? [4, 3] : undefined, text: d.hidden ? 'H' : 'R' })) : []
    return { plots: [{ k: 'v', v }, { k: 'ma', v: ta.sma(v, N(p, 'ma')) }], ...zone(70, 30, C.violet), range: [0, 100], segs, signals: [{ k: 'ob', label: 'Crosses above 70', at: ta.crosses(v, 70).up }, { k: 'os', label: 'Crosses below 30', at: ta.crosses(v, 30).down }, { k: 'mid', label: 'Crosses above 50', at: ta.crosses(v, 50).up }, { k: 'midd', label: 'Crosses below 50', at: ta.crosses(v, 50).down }] }
  },
})
add({
  id: 'macd', name: 'MACD', short: 'MACD', group: 'Momentum', overlay: false, desc: 'Difference between two EMAs with its signal line.', params: [int('fast', 'Fast', 12), int('slow', 'Slow', 26), int('sig', 'Signal', 9), src()],
  plots: [{ k: 'hist', label: 'Histogram', color: C.gray, type: 'columns' }, { k: 'line', label: 'MACD', color: C.blue }, { k: 'signal', label: 'Signal', color: C.orange }],
  signals: [{ k: 'up', label: 'MACD crosses above signal' }, { k: 'dn', label: 'MACD crosses below signal' }, { k: 'zup', label: 'MACD crosses above zero' }, { k: 'zdn', label: 'MACD crosses below zero' }],
  calc(x, p) {
    const m = ta.macd(X(x, p), N(p, 'fast'), N(p, 'slow'), N(p, 'sig')), z = ta.crosses(m.line, 0)
    return { plots: [{ k: 'hist', v: m.hist, colors: signed(x, m.hist) }, { k: 'line', v: m.line }, { k: 'signal', v: m.signal }], hlines: [{ v: 0 }], signals: [...cross(m.line, m.signal, 'MACD crosses above signal', 'MACD crosses below signal'), { k: 'zup', label: 'MACD crosses above zero', at: z.up }, { k: 'zdn', label: 'MACD crosses below zero', at: z.down }] }
  },
})
add({
  id: 'stoch', name: 'Stochastic', short: 'Stoch', group: 'Momentum', overlay: false, desc: 'Where price closed within its recent range.', params: [int('k', '%K length', 14), int('smooth', '%K smoothing', 3), int('d', '%D smoothing', 3)], plots: [{ k: 'k', label: '%K', color: C.blue }, { k: 'd', label: '%D', color: C.orange }],
  signals: [{ k: 'up', label: '%K crosses above %D' }, { k: 'dn', label: '%K crosses below %D' }],
  calc(x, p) { const k = ta.sma(ta.stoch(x.c, x.h, x.l, N(p, 'k')), N(p, 'smooth')), d = ta.sma(k, N(p, 'd')); return { plots: [{ k: 'k', v: k }, { k: 'd', v: d }], ...zone(80, 20, C.blue), range: [0, 100], signals: cross(k, d, '%K crosses above %D', '%K crosses below %D') } },
})
add({
  id: 'stochrsi', name: 'Stochastic RSI', short: 'StochRSI', group: 'Momentum', overlay: false, desc: 'Stochastic applied to RSI.', params: [int('rsi', 'RSI length', 14), int('k', 'Stoch length', 14), int('sk', '%K smoothing', 3), int('sd', '%D smoothing', 3), src()], plots: [{ k: 'k', label: '%K', color: C.blue }, { k: 'd', label: '%D', color: C.orange }],
  signals: [{ k: 'up', label: '%K crosses above %D' }, { k: 'dn', label: '%K crosses below %D' }],
  calc(x, p) { const r = ta.rsi(X(x, p), N(p, 'rsi')), k = ta.sma(ta.stoch(r, r, r, N(p, 'k')), N(p, 'sk')), d = ta.sma(k, N(p, 'sd')); return { plots: [{ k: 'k', v: k }, { k: 'd', v: d }], ...zone(80, 20, C.blue), range: [0, 100], signals: cross(k, d, '%K crosses above %D', '%K crosses below %D') } },
})
add({
  id: 'fromhl', name: 'Distance from High & Low', short: 'From high/low', group: 'Trend', overlay: false, desc: 'How many percent the close is below the highest high and above the lowest low of the last bars. Below −20% is often called a bear market.', params: [int('len', 'Length (0 for all loaded bars)', 250, 0, 2600)],
  plots: [{ k: 'hi', label: 'From high %', color: C.red, width: 1.5 }, { k: 'lo', label: 'From low %', color: C.green, width: 1.5 }],
  calc(x, p) {
    const l = N(p, 'len')
    let top = -Infinity, low = Infinity
    const h = l ? ta.highest(x.h, l) : ta.map(x.h, v => (top = Math.max(top, v))), b = l ? ta.lowest(x.l, l) : ta.map(x.l, v => (low = Math.min(low, v)))
    return { plots: [{ k: 'hi', v: ta.zip(x.c, h, (c, v) => 100 * (c / v - 1)) }, { k: 'lo', v: ta.zip(x.c, b, (c, v) => 100 * (c / v - 1)) }], hlines: [{ v: 0 }] }
  },
})
const osc = (id: string, name: string, short: string, desc: string, params: ParamDef[], color: string, f: (x: CalcCtx, p: Params) => Arr, extra: Partial<IndicatorOutput> & { columns?: boolean; group?: IndicatorDef['group']; level?: number } = {}) => {
  const { columns, group = 'Momentum', level = 0, ...out } = extra
  add({
    id, name, short, group, desc, overlay: false, params, plots: [{ k: 'v', label: short, color, type: columns ? 'columns' : 'line' }], signals: [{ k: 'up', label: `Crosses above ${level}` }, { k: 'dn', label: `Crosses below ${level}` }],
    calc(x, p) { const v = f(x, p); return { plots: [{ k: 'v', v, colors: columns ? signed(x, v) : undefined }], hlines: [{ v: 0 }], signals: cross(v, level, `Crosses above ${level}`, `Crosses below ${level}`), ...out } },
  })
}
osc('cci', 'Commodity Channel Index', 'CCI', 'Distance from the average in mean deviations.', [int('len', 'Length', 20), src('hlc3')], C.blue, (x, p) => ta.cci(X(x, p), N(p, 'len')), zone(100, -100, C.blue))
osc('willr', 'Williams %R', '%R', 'Inverted fast stochastic.', [int('len', 'Length', 14)], C.pink, (x, p) => ta.map(ta.stoch(x.c, x.h, x.l, N(p, 'len')), v => v - 100), { ...zone(-20, -80, C.pink), range: [-100, 0], level: -50 })
osc('roc', 'Rate of Change', 'ROC', 'Percent change over N bars.', [int('len', 'Length', 9), src()], C.blue, (x, p) => ta.roc(X(x, p), N(p, 'len')))
osc('since', 'Change Since a Date', 'Change', 'Percent change from the last close before a day you choose, or since each year began.', [{ k: 'from', label: 'From this day', type: 'date', def: 'year' }], C.blue, (x, p) => changeSince(x.t, x.c, x.ms, S(p, 'from'), x.days))
osc('gap', 'Opening Gap', 'Gap', 'How far a bar opened above or below the close before it, in percent.', [], C.blue, x => x.o.map((o, i) => (i ? (o / x.c[i - 1] - 1) * 100 : NaN)), { columns: true })
osc('madist', 'Distance from Average', 'Distance', 'How far the price is above or below its moving average, in percent.', [int('len', 'Length', 50), sel('type', 'Type', 'SMA', MA_TYPES), src()], C.blue, (x, p) => ta.zip(X(x, p), ta.ma(S(p, 'type'), X(x, p), N(p, 'len'), x.v), (a, b) => (b > 0 ? 100 * (a / b - 1) : NaN)))
osc('mom', 'Momentum', 'Mom', 'Price change over N bars.', [int('len', 'Length', 10), src()], C.blue, (x, p) => ta.change(X(x, p), N(p, 'len')))
osc('ao', 'Awesome Oscillator', 'AO', '5 versus 34 bar average of the midpoint.', [], C.aqua, x => ta.sub(ta.sma(x.hl2, 5), ta.sma(x.hl2, 34)), { columns: true })
osc('ac', 'Accelerator Oscillator', 'AC', 'Momentum of the Awesome Oscillator.', [], C.aqua, x => { const a = ta.sub(ta.sma(x.hl2, 5), ta.sma(x.hl2, 34)); return ta.sub(a, ta.sma(a, 5)) }, { columns: true })
osc('uo', 'Ultimate Oscillator', 'UO', 'Buying pressure over three windows.', [int('a', 'Fast', 7), int('b', 'Middle', 14), int('c', 'Slow', 28)], C.red, (x, p) => ultimate(x.h, x.l, x.c, N(p, 'a'), N(p, 'b'), N(p, 'c')), { ...zone(70, 30, C.red), range: [0, 100], level: 50 })
osc('cmo', 'Chande Momentum Oscillator', 'CMO', 'Net momentum scaled to ±100.', [int('len', 'Length', 9), src()], C.blue, (x, p) => { const d = ta.change(X(x, p)), l = N(p, 'len'); const u = ta.sum(ta.map(d, v => (Number.isNaN(v) ? NaN : Math.max(v, 0))), l), w = ta.sum(ta.map(d, v => (Number.isNaN(v) ? NaN : Math.max(-v, 0))), l); return ta.zip(u, w, (a, b) => (Number.isNaN(a) ? NaN : a + b ? (100 * (a - b)) / (a + b) : 0)) }, { range: [-100, 100] })
osc('dpo', 'Detrended Price Oscillator', 'DPO', 'Price minus a displaced average, to expose cycles.', [int('len', 'Length', 21)], C.green, (x, p) => ta.sub(x.c, ta.shift(ta.sma(x.c, N(p, 'len')), Math.floor(N(p, 'len') / 2) + 1)))
osc('bop', 'Balance of Power', 'BOP', 'Close minus open relative to range.', [int('len', 'Smoothing', 14)], C.red, (x, p) => ta.sma(ta.map(x.c, (c, i) => (x.h[i] > x.l[i] ? (c - x.o[i]) / (x.h[i] - x.l[i]) : 0)), N(p, 'len')), { columns: true })
osc('coppock', 'Coppock Curve', 'Coppock', 'Long-term momentum turning points.', [int('wma', 'WMA', 10), int('a', 'Long ROC', 14), int('b', 'Short ROC', 11)], C.blue, (x, p) => ta.wma(ta.add(ta.roc(x.c, N(p, 'a')), ta.roc(x.c, N(p, 'b'))), N(p, 'wma')))
osc('trix', 'TRIX', 'TRIX', 'Rate of change of a triple-smoothed EMA.', [int('len', 'Length', 18)], C.red, (x, p) => { const e = ta.ema(ta.ema(ta.ema(x.c, N(p, 'len')), N(p, 'len')), N(p, 'len')); return ta.roc(e, 1) })
osc('crsi', 'Connors RSI', 'CRSI', 'RSI, streak RSI and percentile rank combined.', [int('a', 'RSI', 3), int('b', 'Streak RSI', 2), int('c', 'Rank window', 100)], C.blue, (x, p) => {
  const st = new Float64Array(x.n)
  for (let i = 1; i < x.n; i++) st[i] = x.c[i] > x.c[i - 1] ? Math.max(1, st[i - 1] + 1) : x.c[i] < x.c[i - 1] ? Math.min(-1, st[i - 1] - 1) : 0
  const r = ta.roc(x.c, 1), w = N(p, 'c'), a = ta.rsi(x.c, N(p, 'a')), b = ta.rsi(st, N(p, 'b'))
  return ta.map(a, (v, i) => { if (i <= w) return NaN; let k = 0; for (let j = i - w; j < i; j++) if (r[j] < r[i]) k++; return (v + b[i] + (100 * k) / w) / 3 })
}, { ...zone(90, 10, C.blue), range: [0, 100], level: 50 })
osc('ppo', 'Percentage Price Oscillator', 'PPO', 'MACD as a percentage of price.', [int('fast', 'Fast', 12), int('slow', 'Slow', 26), src()], C.blue, (x, p) => ta.zip(ta.ema(X(x, p), N(p, 'fast')), ta.ema(X(x, p), N(p, 'slow')), (a, b) => (100 * (a - b)) / b), { columns: true })
const pair = (id: string, name: string, short: string, desc: string, params: ParamDef[], f: (x: CalcCtx, p: Params) => [Arr, Arr], extra: Partial<IndicatorOutput> = {}, group: IndicatorDef['group'] = 'Momentum') =>
  add({
    id, name, short, group, desc, overlay: false, params, plots: [{ k: 'v', label: short, color: C.blue }, { k: 'sig', label: 'Signal', color: C.orange }], signals: [{ k: 'up', label: 'Crosses above signal' }, { k: 'dn', label: 'Crosses below signal' }],
    calc(x, p) { const [v, s] = f(x, p); return { plots: [{ k: 'v', v }, { k: 'sig', v: s }], hlines: [{ v: 0 }], signals: cross(v, s, 'Crosses above signal', 'Crosses below signal'), ...extra } },
  })
pair('tsi', 'True Strength Index', 'TSI', 'Double-smoothed momentum.', [int('long', 'Long', 25), int('short', 'Short', 13), int('sig', 'Signal', 13)], (x, p) => {
  const d = ta.change(x.c), f = (a: Arr) => ta.ema(ta.ema(a, N(p, 'long')), N(p, 'short'))
  const t = ta.ratio(f(d), f(ta.map(d, Math.abs)), 100)
  return [t, ta.ema(t, N(p, 'sig'))]
})
pair('kst', 'Know Sure Thing', 'KST', 'Weighted sum of four smoothed rates of change.', [int('sig', 'Signal', 9)], (x, p) => {
  const r = (a: number, b: number) => ta.sma(ta.roc(x.c, a), b)
  const a = r(10, 10), b = r(15, 10), c = r(20, 10), d = r(30, 15)
  const k = ta.map(a, (v, i) => v + 2 * b[i] + 3 * c[i] + 4 * d[i])
  return [k, ta.sma(k, N(p, 'sig'))]
})
pair('fisher', 'Fisher Transform', 'Fisher', 'Sharpens turning points by normalising price.', [int('len', 'Length', 9)], (x, p) => {
  const hh = ta.highest(x.hl2, N(p, 'len')), ll = ta.lowest(x.hl2, N(p, 'len')), f = ta.arr(x.n)
  let v = 0, y = 0
  for (let i = 0; i < x.n; i++) {
    if (Number.isNaN(hh[i])) continue
    const r = hh[i] - ll[i]
    v = Math.max(-0.999, Math.min(0.999, 0.66 * ((r ? (x.hl2[i] - ll[i]) / r : 0.5) - 0.5) + 0.67 * v))
    y = 0.5 * Math.log((1 + v) / (1 - v)) + 0.5 * y
    f[i] = y
  }
  return [f, ta.shift(f, 1)]
})
pair('rvgi', 'Relative Vigor Index', 'RVGI', 'Closing strength relative to range.', [int('len', 'Length', 10)], (x, p) => {
  const sw = (a: Arr) => ta.map(a, (v, i) => (i < 3 ? NaN : (v + 2 * a[i - 1] + 2 * a[i - 2] + a[i - 3]) / 6))
  const v = ta.ratio(ta.sum(sw(ta.sub(x.c, x.o)), N(p, 'len')), ta.sum(sw(ta.sub(x.h, x.l)), N(p, 'len')))
  return [v, sw(v)]
})
pair('smi', 'SMI Ergodic', 'SMIIO', 'Smoothed momentum index with signal.', [int('long', 'Long', 20), int('short', 'Short', 5), int('sig', 'Signal', 5)], (x, p) => {
  const d = ta.change(x.c), f = (a: Arr) => ta.ema(ta.ema(a, N(p, 'long')), N(p, 'short'))
  const t = ta.ratio(f(d), f(ta.map(d, Math.abs)))
  return [t, ta.ema(t, N(p, 'sig'))]
})
pair('wavetrend', 'WaveTrend', 'WT', 'Channel oscillator with overbought and oversold zones.', [int('a', 'Channel', 10), int('b', 'Average', 21)], (x, p) => {
  const e = ta.ema(x.hlc3, N(p, 'a')), d = ta.ema(ta.zip(x.hlc3, e, (a, b) => Math.abs(a - b)), N(p, 'a'))
  const ci = ta.map(e, (v, i) => (d[i] ? (x.hlc3[i] - v) / (0.015 * d[i]) : Number.isNaN(d[i]) ? NaN : 0))
  const t = ta.ema(ci, N(p, 'b'))
  return [t, ta.sma(t, 4)]
}, zone(53, -53, C.blue))
osc('stc', 'Schaff Trend Cycle', 'STC', 'MACD run through a double stochastic.', [int('cyc', 'Cycle', 10), int('fast', 'Fast', 23), int('slow', 'Slow', 50)], C.violet, (x, p) => {
  const m = ta.sub(ta.ema(x.c, N(p, 'fast')), ta.ema(x.c, N(p, 'slow')))
  const pass = (a: Arr) => { const s = ta.stoch(a, a, a, N(p, 'cyc')), r = ta.arr(x.n); let y = NaN; for (let i = 0; i < x.n; i++) { if (Number.isNaN(s[i])) continue; y = Number.isNaN(y) ? s[i] : y + 0.5 * (s[i] - y); r[i] = y } return r }
  return pass(pass(m))
}, { ...zone(75, 25, C.violet), range: [0, 100], level: 50 })
add({
  id: 'elder', name: 'Elder Ray (Bull Bear Power)', short: 'Elder Ray', group: 'Momentum', overlay: false, desc: 'How far highs and lows stretch from an EMA.', params: [int('len', 'EMA length', 13)], plots: [{ k: 'bull', label: 'Bull power', color: C.aqua, type: 'columns' }, { k: 'bear', label: 'Bear power', color: C.red, type: 'columns' }],
  calc(x, p) { const e = ta.ema(x.c, N(p, 'len')); return { plots: [{ k: 'bull', v: ta.sub(x.h, e) }, { k: 'bear', v: ta.sub(x.l, e) }], hlines: [{ v: 0 }] } },
})
add({
  id: 'squeeze', name: 'TTM-style Squeeze Momentum', short: 'Squeeze', group: 'Momentum', overlay: false, desc: 'Momentum histogram with dots that show when volatility is compressed.', params: [int('len', 'Length', 20), flt('bb', 'BB deviations', 2), flt('kc', 'KC multiplier', 1.5)],
  plots: [{ k: 'v', label: 'Momentum', color: C.aqua, type: 'columns' }, { k: 'sq', label: 'Squeeze', color: C.gray, type: 'dots', width: 2.5 }], signals: [{ k: 'on', label: 'Squeeze starts' }, { k: 'fireup', label: 'Squeeze fires up' }, { k: 'firedn', label: 'Squeeze fires down' }],
  calc(x, p) {
    const l = N(p, 'len'), m = ta.sma(x.c, l), sd = ta.stdev(x.c, l), r = ta.sma(ta.trueRange(x.h, x.l, x.c), l)
    const hh = ta.highest(x.h, l), ll = ta.lowest(x.l, l)
    const v = ta.linreg(ta.map(x.c, (c, i) => c - ((hh[i] + ll[i]) / 2 + m[i]) / 2), l).value
    const on = Array.from(sd, (s, i) => N(p, 'bb') * s < N(p, 'kc') * r[i])
    const ev = (f: (i: number) => boolean) => at(x.n, on.map((_, i) => (i && f(i) ? i : -1)))
    return { plots: [{ k: 'v', v, colors: signed(x, v) }, { k: 'sq', v: ta.map(m, q => (Number.isNaN(q) ? NaN : 0)), colors: on.map(o => (o ? C.yellow : alpha(C.gray, 0.45))) }], signals: [{ k: 'on', label: 'Squeeze starts', at: ev(i => on[i] && !on[i - 1]) }, { k: 'fireup', label: 'Squeeze fires up', at: ev(i => !on[i] && on[i - 1] && v[i] > 0) }, { k: 'firedn', label: 'Squeeze fires down', at: ev(i => !on[i] && on[i - 1] && v[i] <= 0) }] }
  },
})

/* ================================================================= Volatility */
add({
  id: 'bb', name: 'Bollinger Bands', short: 'BB', group: 'Volatility', overlay: true, desc: 'Average with standard-deviation bands.', params: [int('len', 'Length', 20), flt('mult', 'Deviations', 2), sel('type', 'Basis', 'SMA', MA_TYPES), src()], plots: band3(C.blue), signals: bandSignals,
  calc(x, p) { const a = X(x, p), m = ta.ma(S(p, 'type'), a, N(p, 'len'), x.v), s = ta.stdev(a, N(p, 'len')), k = N(p, 'mult'); return bandOut(x, { mid: m, up: ta.zip(m, s, (u, w) => u + k * w), dn: ta.zip(m, s, (u, w) => u - k * w) }, C.blue) },
})
add({
  id: 'kc', name: 'Keltner Channel', short: 'KC', group: 'Volatility', overlay: true, desc: 'EMA with ATR bands.', params: [int('len', 'Length', 20), flt('mult', 'Multiplier', 2), int('atr', 'ATR length', 10), src()], plots: band3(C.aqua), signals: bandSignals,
  calc(x, p) { const m = ta.ema(X(x, p), N(p, 'len')), s = ta.atr(x.h, x.l, x.c, N(p, 'atr')), k = N(p, 'mult'); return bandOut(x, { mid: m, up: ta.zip(m, s, (u, w) => u + k * w), dn: ta.zip(m, s, (u, w) => u - k * w) }, C.aqua) },
})
add({
  id: 'env', name: 'Envelope', short: 'Env', group: 'Volatility', overlay: true, desc: 'Average with fixed percentage bands.', params: [int('len', 'Length', 20), flt('pct', 'Percent', 2), sel('type', 'Basis', 'SMA', MA_TYPES), src()], plots: band3(C.orange), signals: bandSignals,
  calc(x, p) { const m = ta.ma(S(p, 'type'), X(x, p), N(p, 'len'), x.v), k = N(p, 'pct') / 100; return bandOut(x, { mid: m, up: ta.scale(m, 1 + k), dn: ta.scale(m, 1 - k) }, C.orange) },
})
const vol = { group: 'Volatility' as const }
osc('atr', 'Average True Range', 'ATR', 'Typical bar range, smoothed.', [int('len', 'Length', 14)], C.red, (x, p) => ta.atr(x.h, x.l, x.c, N(p, 'len')), { ...vol, hlines: [] })
osc('natr', 'ATR Percent', 'ATR%', 'ATR as a percentage of price.', [int('len', 'Length', 14)], C.red, (x, p) => ta.zip(ta.atr(x.h, x.l, x.c, N(p, 'len')), x.c, (a, b) => (100 * a) / b), { ...vol, hlines: [] })
osc('bbp', 'Bollinger %B', '%B', 'Position of price inside the bands.', [int('len', 'Length', 20), flt('mult', 'Deviations', 2), src()], C.aqua, (x, p) => { const a = X(x, p), m = ta.sma(a, N(p, 'len')), s = ta.stdev(a, N(p, 'len')), k = N(p, 'mult'); return ta.map(a, (v, i) => (s[i] ? (v - m[i] + k * s[i]) / (2 * k * s[i]) : NaN)) }, { ...vol, hlines: [{ v: 1 }, { v: 0.5 }, { v: 0 }], fills: [{ a: 1, b: 0, color: alpha(C.aqua, 0.06) }] })
osc('bbw', 'Bollinger Bandwidth', 'BBW', 'Width of the bands relative to their basis.', [int('len', 'Length', 20), flt('mult', 'Deviations', 2), src()], C.blue, (x, p) => ta.zip(ta.stdev(X(x, p), N(p, 'len')), ta.sma(X(x, p), N(p, 'len')), (s, m) => (200 * N(p, 'mult') * s) / m), { ...vol, hlines: [] })
osc('stdev', 'Standard Deviation', 'StdDev', 'Dispersion of price.', [int('len', 'Length', 20), src()], C.blue, (x, p) => ta.stdev(X(x, p), N(p, 'len')), { ...vol, hlines: [] })
osc('hv', 'Historical Volatility', 'HV', 'Annualised volatility of log returns.', [int('len', 'Length', 20)], C.blue, (x, p) => {
  const r = ta.map(x.c, (c, i) => (i ? Math.log(c / x.c[i - 1]) : NaN)), l = N(p, 'len'), span = x.n > 30 ? x.t[x.n - 1] - x.t[0] : 0, per = span > 0 ? ((x.n - 1) * 365.25 * DAY) / span : (365 * DAY) / x.ms
  return ta.map(ta.stdev(r, l), v => 100 * v * Math.sqrt((per * l) / Math.max(1, l - 1)))
}, { ...vol, hlines: [] })
osc('chaikinvol', 'Chaikin Volatility', 'ChVol', 'Rate of change of the averaged range.', [int('len', 'Length', 10), int('roc', 'ROC', 10)], C.pink, (x, p) => ta.roc(ta.ema(ta.sub(x.h, x.l), N(p, 'len')), N(p, 'roc')), vol)
osc('ulcer', 'Ulcer Index', 'Ulcer', 'Depth and duration of drawdowns.', [int('len', 'Length', 14)], C.red, (x, p) => { const l = N(p, 'len'), d = ta.zip(x.c, ta.highest(x.c, l), (c, h) => ((100 * (c - h)) / h) ** 2); return ta.map(ta.sma(d, l), Math.sqrt) }, { ...vol, hlines: [] })

/* ================================================================= Volume */
add({
  id: 'vol', name: 'Volume', short: 'Vol', group: 'Volume', overlay: true, underlay: true, desc: 'Traded volume with its average.', params: [int('ma', 'Average', 20), bool('split', 'Split buy / sell', false)],
  plots: [{ k: 'v', label: 'Volume', color: C.gray, type: 'columns' }, { k: 'buy', label: 'Buy', color: C.gray, type: 'columns' }, { k: 'ma', label: 'Average', color: C.yellow, width: 1 }], signals: [{ k: 'spike', label: 'Volume above 2× average' }],
  calc(x, p) {
    const split = B(p, 'split'), m = ta.sma(x.v, N(p, 'ma'))
    return { plots: [{ k: 'v', v: x.v, colors: Array.from(x.c, (c, i) => alpha(split || c < x.o[i] ? x.down : x.up, 0.42)) }, { k: 'buy', v: split ? ta.from(x.bars, buyVol) : ta.arr(x.n), colors: Array.from(x.c, () => alpha(x.up, 0.8)) }, { k: 'ma', v: m }], signals: [{ k: 'spike', label: 'Volume above 2× average', at: at(x.n, Array.from(x.v, (v, i) => (v > 2 * m[i] ? i : -1))) }] }
  },
})
const vwapCalc = (x: CalcCtx, starts: (i: number) => boolean, k1: number) => {
  const v = ta.arr(x.n), u = ta.arr(x.n), d = ta.arr(x.n)
  let pv = 0, vv = 0, pp = 0
  for (let i = 0; i < x.n; i++) {
    if (starts(i)) { pv = 0; vv = 0; pp = 0 }
    const w = x.v[i] || 1e-12
    pv += x.hlc3[i] * w; vv += w; pp += x.hlc3[i] ** 2 * w
    const m = pv / vv, s = Math.sqrt(Math.max(0, pp / vv - m * m)) * k1
    v[i] = m; u[i] = m + s; d[i] = m - s
  }
  return { mid: v, up: u, dn: d }
}
add({
  id: 'vwap', name: 'VWAP', short: 'VWAP', group: 'Volume', overlay: true, desc: 'Volume weighted average price, restarted each day, week, month or year.', params: [sel('anchor', 'Restart every', 'Day', ['Day', 'Week', 'Month', 'Year']), flt('mult', 'Band deviations', 1), bool('bands', 'Show bands')],
  plots: [{ k: 'mid', label: 'VWAP', color: C.blue, width: 2 }, { k: 'up', label: 'Upper', color: C.green, width: 1 }, { k: 'dn', label: 'Lower', color: C.green, width: 1 }], signals: [{ k: 'up', label: 'Price crosses above VWAP' }, { k: 'dn', label: 'Price crosses below VWAP' }],
  calc(x, p) {
    const a = S(p, 'anchor')
    const key = (t: number) => (a === 'Year' ? new Date(t).getUTCFullYear() : bucketStart(t, iv(a === 'Day' ? '1D' : a === 'Week' ? '1W' : '1M')))
    const v = vwapCalc(x, i => !i || key(x.t[i]) !== key(x.t[i - 1]), N(p, 'mult'))
    if (!B(p, 'bands')) { v.up.fill(NaN); v.dn.fill(NaN) }
    return { ...bands(v, C.green), signals: cross(x.c, v.mid, 'Price crosses above VWAP', 'Price crosses below VWAP') }
  },
})
osc('obv', 'On Balance Volume', 'OBV', 'Running total of signed volume.', [], C.blue, x => { let s = 0; return ta.map(x.c, (c, i) => (s += i ? Math.sign(c - x.c[i - 1]) * x.v[i] : 0)) }, { group: 'Volume', hlines: [] })
osc('delta', 'Volume Delta', 'Delta', 'Buying minus selling volume. Estimated from the shape of each bar.', [], C.aqua, x => ta.from(x.bars, b => 2 * buyVol(b) - b.v), { group: 'Volume', columns: true })
osc('cvd', 'Cumulative Volume Delta', 'CVD', 'Running total of delta, restarted each period.', [sel('reset', 'Restart every', 'Day', ['Never', 'Day', 'Week', 'Month'])], C.blue, (x, p) => { const r = S(p, 'reset'); const key = (t: number) => (r === 'Never' ? 0 : bucketStart(t, iv(r === 'Day' ? '1D' : r === 'Week' ? '1W' : '1M'))); let s = 0; return ta.map(x.c, (_, i) => { if (i && key(x.t[i]) !== key(x.t[i - 1])) s = 0; return (s += 2 * buyVol(x.bars[i]) - x.v[i]) }) }, { group: 'Volume' })
osc('mfi', 'Money Flow Index', 'MFI', 'Volume-weighted RSI.', [int('len', 'Length', 14)], C.violet, (x, p) => {
  const l = N(p, 'len'), u = ta.map(x.hlc3, (v, i) => (i ? (v > x.hlc3[i - 1] ? v * x.v[i] : 0) : NaN)), d = ta.map(x.hlc3, (v, i) => (i ? (v < x.hlc3[i - 1] ? v * x.v[i] : 0) : NaN))
  return ta.zip(ta.sum(u, l), ta.sum(d, l), (a, b) => (Number.isNaN(a) ? NaN : a + b > 0 ? (100 * a) / (a + b) : 50))
}, { group: 'Volume', ...zone(80, 20, C.violet), range: [0, 100], level: 50 })
const clv = (x: CalcCtx) => ta.map(x.c, (c, i) => (x.h[i] > x.l[i] ? ((2 * c - x.l[i] - x.h[i]) / (x.h[i] - x.l[i])) * x.v[i] : 0))
osc('cmf', 'Chaikin Money Flow', 'CMF', 'Accumulation versus distribution over N bars.', [int('len', 'Length', 20)], C.green, (x, p) => ta.ratio(ta.sum(clv(x), N(p, 'len')), ta.sum(x.v, N(p, 'len'))), { group: 'Volume' })
const adl = (x: CalcCtx) => { let s = 0; return ta.map(clv(x), v => (s += v)) }
osc('ad', 'Accumulation / Distribution', 'A/D', 'Running total of money flow volume.', [], C.green, adl, { group: 'Volume', hlines: [] })
osc('chaikin', 'Chaikin Oscillator', 'ChOsc', 'Momentum of the A/D line.', [int('fast', 'Fast', 3), int('slow', 'Slow', 10)], C.pink, (x, p) => { const a = adl(x); return ta.sub(ta.ema(a, N(p, 'fast')), ta.ema(a, N(p, 'slow'))) }, { group: 'Volume' })
osc('eom', 'Ease of Movement', 'EOM', 'How easily price moves on its volume.', [int('len', 'Length', 14)], C.green, (x, p) => ta.sma(ta.map(x.hl2, (v, i) => (i && x.v[i] ? ((v - x.hl2[i - 1]) * (x.h[i] - x.l[i]) * 1e4) / x.v[i] : NaN)), N(p, 'len')), { group: 'Volume' })
osc('force', 'Elder Force Index', 'Force', 'Price change times volume, smoothed.', [int('len', 'Length', 13)], C.red, (x, p) => ta.ema(ta.map(x.c, (c, i) => (i ? (c - x.c[i - 1]) * x.v[i] : NaN)), N(p, 'len')), { group: 'Volume' })
osc('pvt', 'Price Volume Trend', 'PVT', 'Volume weighted by percent change.', [], C.blue, x => { let s = 0; return ta.map(x.c, (c, i) => (s += i ? ((c - x.c[i - 1]) / x.c[i - 1]) * x.v[i] : 0)) }, { group: 'Volume', hlines: [] })
osc('volosc', 'Volume Oscillator', 'VolOsc', 'Short versus long volume average, in percent.', [int('fast', 'Fast', 5), int('slow', 'Slow', 10)], C.blue, (x, p) => ta.map(ta.ratio(ta.ema(x.v, N(p, 'fast')), ta.ema(x.v, N(p, 'slow')), 100), v => v - 100), { group: 'Volume' })
osc('rvol', 'Relative Volume', 'RVOL', 'Volume divided by its average.', [int('len', 'Length', 20)], C.yellow, (x, p) => { const m = ta.shift(ta.sma(x.v, N(p, 'len')), 1); return ta.zip(x.v, m, (a, b) => (b ? a / b : NaN)) }, { group: 'Volume', hlines: [{ v: 1 }, { v: 2 }], level: 2 })
for (const [id, name, cond] of [['nvi', 'Negative Volume Index', (a: number, b: number) => a < b], ['pvi', 'Positive Volume Index', (a: number, b: number) => a > b]] as const)
  pair(id, name, id.toUpperCase(), `Cumulative return on ${id === 'nvi' ? 'quieter' : 'busier'} bars with its average.`, [int('ma', 'EMA', 255)], (x, p) => { let s = 1000; const v = ta.map(x.c, (c, i) => (i && cond(x.v[i], x.v[i - 1]) ? (s *= c / x.c[i - 1]) : s)); return [v, ta.ema(v, N(p, 'ma'))] }, { hlines: [] }, 'Volume')
pair('klinger', 'Klinger Oscillator', 'KVO', 'Volume force over two horizons.', [int('fast', 'Fast', 34), int('slow', 'Slow', 55), int('sig', 'Signal', 13)], (x, p) => { const f = ta.map(x.hlc3, (v, i) => (i ? (v >= x.hlc3[i - 1] ? x.v[i] : -x.v[i]) : NaN)), k = ta.sub(ta.ema(f, N(p, 'fast')), ta.ema(f, N(p, 'slow'))); return [k, ta.ema(k, N(p, 'sig'))] }, {}, 'Volume')

const profSegs = (pr: Profile, i1: number, i2: number): Seg[] => [
  { i1, p1: pr.poc, i2, p2: pr.poc, color: C.red, width: 1.5 }, { i1, p1: pr.vah, i2, p2: pr.vah, color: C.gray, dash: [3, 3] }, { i1, p1: pr.val, i2, p2: pr.val, color: C.gray, dash: [3, 3] },
]
add({
  id: 'vrvp', name: 'Visible Range Volume Profile', short: 'VRVP', group: 'Volume', overlay: true, viewDependent: true, desc: 'Volume at price for whatever is on screen, with point of control and value area.', params: [int('rows', 'Rows', 60, 10, 400), int('va', 'Value area %', 70, 10, 99), int('width', 'Width %', 28, 5, 90), sel('side', 'Side', 'Right', ['Left', 'Right'])], plots: [],
  calc(x, p) {
    const [a, b] = x.view ?? [Math.max(0, x.n - 200), x.n - 1]
    const pr = volumeProfile(x.bars, a, b, N(p, 'rows'), N(p, 'va') / 100, { width: N(p, 'width') / 100, anchor: S(p, 'side') === 'Left' ? 'left' : 'right' })
    return { plots: [], profiles: pr ? [pr] : [], segs: pr ? profSegs(pr, a, b) : [] }
  },
})
const sessions = (x: CalcCtx, per: string) => {
  const k = iv(per === 'Day' ? '1D' : per === 'Week' ? '1W' : '1M')
  const r: [number, number][] = []
  let s = 0
  for (let i = 1; i <= x.n; i++) if (i === x.n || bucketStart(x.t[i], k) !== bucketStart(x.t[i - 1], k)) { r.push([s, i - 1]); s = i }
  return r
}
add({
  id: 'svp', name: 'Session Volume Profile', short: 'SVP', group: 'Volume', overlay: true, heavy: true, desc: 'A separate volume profile for every day, week or month.', params: [sel('per', 'Period', 'Day', ['Day', 'Week', 'Month']), int('rows', 'Rows', 40, 10, 200), int('va', 'Value area %', 70, 10, 99), int('max', 'Periods', 20, 1, 100)], plots: [],
  calc(x, p) {
    const segs: Seg[] = [], profiles: Profile[] = []
    for (const [a, b] of sessions(x, S(p, 'per')).slice(-N(p, 'max'))) {
      const pr = volumeProfile(x.bars, a, b, N(p, 'rows'), N(p, 'va') / 100, { width: 0.65 })
      if (pr) { profiles.push(pr); segs.push(...profSegs(pr, a, b)) }
    }
    return { plots: [], profiles, segs }
  },
})
add({
  id: 'tpo', name: 'Market Profile (TPO)', short: 'TPO', group: 'Volume', overlay: true, heavy: true, desc: 'Time at price by 30-minute letter. Use intervals of 30 minutes or less.', params: [sel('per', 'Period', 'Day', ['Day', 'Week']), int('ticks', 'Rows per ATR', 6, 1, 50), int('max', 'Periods', 10, 1, 60)], plots: [],
  calc(x, p) {
    const ss = sessions(x, S(p, 'per')).slice(-N(p, 'max'))
    if (!ss.length || x.ms > 30 * 60e3) return { plots: [], table: [[{ text: 'TPO needs an interval of 30 minutes or less', color: C.yellow }]] }
    const d = ss.map(([a, b]) => { let h = -Infinity, l = Infinity; for (let i = a; i <= b; i++) { h = Math.max(h, x.h[i]); l = Math.min(l, x.l[i]) } return h - l }).sort((m, n) => m - n)
    const step = niceStep((d[d.length >> 1] || 1) / (N(p, 'ticks') * 5))
    const per = S(p, 'per') === 'Week' ? 4 * 36e5 : 30 * 60e3
    const segs: Seg[] = [], profiles: Profile[] = []
    for (const [a, b] of ss) { const pr = timeProfile(x.bars, a, b, step, per); if (pr) { profiles.push(pr); segs.push(...profSegs(pr, a, b)) } }
    return { plots: [], profiles, segs }
  },
})

/* ================================================================= Levels & sessions */
add({
  id: 'pivots', name: 'Pivot Points', short: 'Pivots', group: 'Levels & sessions', overlay: true, desc: 'Classic, Fibonacci, Camarilla or Woodie levels from the prior period.', params: [sel('kind', 'Method', 'Classic', ['Classic', 'Fibonacci', 'Camarilla', 'Woodie']), sel('per', 'Period', 'Auto', ['Auto', 'Day', 'Week', 'Month']), int('back', 'Periods shown', 3, 1, 50)], plots: [],
  calc(x, p) {
    const per = S(p, 'per') === 'Auto' ? (x.ms < 36e5 ? 'Day' : x.ms < 4 * 36e5 ? 'Week' : 'Month') : S(p, 'per')
    const ss = sessions(x, per), segs: Seg[] = []
    for (let s = Math.max(1, ss.length - N(p, 'back')); s < ss.length; s++) {
      const [a0, b0] = ss[s - 1], [a, b] = ss[s]
      let h = -Infinity, l = Infinity
      for (let i = a0; i <= b0; i++) { h = Math.max(h, x.h[i]); l = Math.min(l, x.l[i]) }
      const c = x.c[b0], r = h - l, kind = S(p, 'kind')
      const P = kind === 'Woodie' ? (h + l + 2 * x.o[a]) / 4 : (h + l + c) / 3
      const L: [string, number][] = kind === 'Fibonacci' ? [['P', P], ['R1', P + 0.382 * r], ['R2', P + 0.618 * r], ['R3', P + r], ['S1', P - 0.382 * r], ['S2', P - 0.618 * r], ['S3', P - r]]
        : kind === 'Camarilla' ? [['P', P], ...[1, 2, 3, 4].flatMap(k => { const d = (r * 1.1) / [12, 6, 4, 2][k - 1]; return [[`R${k}`, c + d], [`S${k}`, c - d]] as [string, number][] })]
        : [['P', P], ['R1', 2 * P - l], ['S1', 2 * P - h], ['R2', P + r], ['S2', P - r], ['R3', h + 2 * (P - l)], ['S3', l - 2 * (h - P)]]
      for (const [t, v] of L) segs.push({ i1: a, p1: v, i2: b, p2: v, color: t === 'P' ? C.yellow : t[0] === 'R' ? x.down : x.up, width: 1, text: t, textAt: 0 })
    }
    return { plots: [], segs }
  },
})
add({
  id: 'hilo', name: 'Previous High / Low', short: 'Prev H/L', group: 'Levels & sessions', overlay: true, desc: "Yesterday's, last week's and last month's extremes.", params: [bool('d', 'Day'), bool('w', 'Week'), bool('m', 'Month', false)], plots: [],
  calc(x, p) {
    const segs: Seg[] = []
    for (const [k, per, n, col] of [['d', 'Day', 'D', C.blue], ['w', 'Week', 'W', C.orange], ['m', 'Month', 'M', C.violet]] as const) {
      if (!B(p, k)) continue
      const ss = sessions(x, per)
      if (ss.length < 2) continue
      const [a, b] = ss[ss.length - 2]
      let hi = a, lo = a
      for (let i = a; i <= b; i++) { if (x.h[i] > x.h[hi]) hi = i; if (x.l[i] < x.l[lo]) lo = i }
      segs.push({ i1: hi, p1: x.h[hi], i2: x.n - 1, p2: x.h[hi], color: col, text: `P${n}H`, extend: 'right' }, { i1: lo, p1: x.l[lo], i2: x.n - 1, p2: x.l[lo], color: col, text: `P${n}L`, extend: 'right' })
    }
    return { plots: [], segs }
  },
})
add({
  id: 'sessions', name: 'Trading Sessions', short: 'Sessions', group: 'Levels & sessions', overlay: true, desc: 'Boxes for Asia, London and New York hours (UTC, editable).', params: [bool('asia', 'Asia'), int('a1', 'Asia opens', 0, 0, 23), int('a2', 'Asia closes', 9, 1, 24), bool('lon', 'London'), int('l1', 'London opens', 7, 0, 23), int('l2', 'London closes', 16, 1, 24), bool('ny', 'New York'), int('n1', 'New York opens', 13, 0, 23), int('n2', 'New York closes', 21, 1, 24)], plots: [],
  calc(x, p) {
    const boxes: ZoneBox[] = []
    if (x.ms > 2 * 36e5) return { plots: [], table: [[{ text: 'Sessions need an interval of 2 hours or less', color: C.yellow }]] }
    for (const [on, s, e, name, col] of [['asia', 'a1', 'a2', 'Asia', C.violet], ['lon', 'l1', 'l2', 'London', C.blue], ['ny', 'n1', 'n2', 'New York', C.orange]] as const) {
      if (!B(p, on)) continue
      let cur: ZoneBox | null = null
      for (let i = Math.max(0, x.n - 5000); i < x.n; i++) {
        const hr = (x.t[i] % DAY) / 36e5
        if (hr >= N(p, s) && hr < N(p, e)) {
          if (!cur || x.t[i] - x.t[cur.i1] > 12 * 36e5) { cur = { i1: i, i2: i, p1: x.h[i], p2: x.l[i], fill: alpha(col, 0.07), stroke: alpha(col, 0.35), text: name }; boxes.push(cur) }
          cur.i2 = i; cur.p1 = Math.max(cur.p1, x.h[i]); cur.p2 = Math.min(cur.p2, x.l[i])
        } else cur = null
      }
    }
    return { plots: [], boxes }
  },
})
add({
  id: 'range52', name: '52-Week High / Low', short: '52W', group: 'Levels & sessions', overlay: true, desc: 'Yearly extremes from loaded history.', params: [], plots: [],
  calc(x) {
    let hi = -1, lo = -1
    for (let i = x.n - 1; i >= 0 && x.t[i] > x.t[x.n - 1] - 365 * DAY; i--) { if (hi < 0 || x.h[i] > x.h[hi]) hi = i; if (lo < 0 || x.l[i] < x.l[lo]) lo = i }
    return hi < 0 ? { plots: [] } : { plots: [], segs: [{ i1: hi, p1: x.h[hi], i2: x.n - 1, p2: x.h[hi], color: x.up, text: '52W high', extend: 'right' }, { i1: lo, p1: x.l[lo], i2: x.n - 1, p2: x.l[lo], color: x.down, text: '52W low', extend: 'right' }] }
  },
})

/* ================================================================= Auto analysis */
add({
  id: 'auto_sr', name: 'Auto Support & Resistance', short: 'Auto S/R', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Finds price zones with repeated reactions, weighted by recency and volume.', params: [int('str', 'Pivot strength', 5, 2, 50), int('max', 'Zones', 6, 1, 30), int('look', 'Lookback', 600, 50, 10000)], plots: [], signals: [{ k: 'up', label: 'Breaks above resistance' }, { k: 'dn', label: 'Breaks below support' }],
  calc(x, p) {
    const lv = levels(x.h, x.l, x.c, x.v, { strength: N(p, 'str'), max: N(p, 'max'), lookback: N(p, 'look') })
    // Judge breaks against the zones that were known one bar earlier. A rule can ask for more bars than the last one.
    const e = x.n - 1, up: number[] = [], dn: number[] = []
    for (let i = e; i > e - Math.max(1, +(p.past ?? 1)) && (i === e || i >= 60); i--) for (const q of levels(x.h.slice(0, i), x.l.slice(0, i), x.c.slice(0, i), x.v.slice(0, i), { strength: N(p, 'str'), max: N(p, 'max'), lookback: N(p, 'look') })) { if (x.c[i] > q.hi && x.c[i - 1] <= q.hi) up.push(i); if (x.c[i] < q.lo && x.c[i - 1] >= q.lo) dn.push(i) }
    return {
      plots: [],
      boxes: lv.map(q => { const col = q.kind === 'support' ? x.up : x.down; return { i1: q.first, i2: e, p1: q.hi, p2: q.lo, fill: alpha(col, Math.min(0.24, 0.07 + q.score * 0.02)), extend: true, text: `${q.touches}×` } }),
      segs: lv.map(q => ({ i1: q.first, i2: e, p1: q.p, p2: q.p, color: alpha(q.kind === 'support' ? x.up : x.down, 0.9), width: 1, extend: 'right' as const })),
      signals: [{ k: 'up', label: 'Breaks above resistance', at: at(x.n, up) }, { k: 'dn', label: 'Breaks below support', at: at(x.n, dn) }],
    }
  },
})
add({
  id: 'auto_tl', name: 'Auto Trendlines', short: 'Auto lines', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Draws the best-supported trendlines and flags breaks.', params: [int('str', 'Pivot strength', 5, 2, 50), int('per', 'Lines per side', 2, 1, 6), int('look', 'Lookback', 400, 50, 5000)], plots: [], signals: [{ k: 'up', label: 'Breaks above trendline' }, { k: 'dn', label: 'Breaks below trendline' }],
  calc(x, p) {
    const tl = trendlines(x.h, x.l, x.c, { strength: N(p, 'str'), perSide: N(p, 'per'), lookback: N(p, 'look') })
    const up = tl.filter(t => t.broken !== null && t.kind === 'resistance'), dn = tl.filter(t => t.broken !== null && t.kind === 'support')
    return {
      plots: [],
      segs: tl.map((t, j) => ({ i1: t.i1, p1: t.p1, i2: t.i2, p2: t.p2, color: t.kind === 'support' ? x.up : x.down, width: 1.5, dash: t.broken !== null ? [5, 4] : undefined, extend: 'right' as const, text: `${t.touches} touches`, textAt: 0.35 + (j % 4) * 0.1 })),
      markers: tl.filter(t => t.broken !== null).map(t => ({ i: t.broken!, pos: 'at' as const, price: lineAt(t, t.broken!), shape: 'circle' as const, color: t.kind === 'resistance' ? x.up : x.down, text: 'Break' })),
      signals: [{ k: 'up', label: 'Breaks above trendline', at: at(x.n, up.map(t => t.broken!)) }, { k: 'dn', label: 'Breaks below trendline', at: at(x.n, dn.map(t => t.broken!)) }],
    }
  },
})
add({
  id: 'auto_patterns', name: 'Auto Chart Patterns', short: 'Patterns', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Head and shoulders, double and triple tops, triangles, wedges, flags, rectangles and channels, with targets and outcomes.', params: [flt('sens', 'Swing size (ATR)', 2.5, 1, 15, 0.5), int('max', 'Patterns shown', 6, 1, 60), bool('targets', 'Show targets'), bool('channels', 'Include channels', false)], plots: [], signals: [{ k: 'up', label: 'Bullish breakout' }, { k: 'dn', label: 'Bearish breakdown' }],
  calc(x, p) {
    const all = chartPatterns(x.h, x.l, x.c, { sens: N(p, 'sens') }).filter(q => B(p, 'channels') || !/channel/.test(q.name)), segs: Seg[] = [], markers: Marker[] = []
    for (const q of all.slice(-N(p, 'max'))) {
      const col = q.bias === 1 ? x.up : q.bias === -1 ? x.down : C.blue
      for (let i = 1; i < q.path.length; i++) segs.push({ i1: q.path[i - 1].i, p1: q.path[i - 1].p, i2: q.path[i].i, p2: q.path[i].p, color: alpha(col, 0.85), width: 1.5 })
      for (const l of q.lines) segs.push({ ...l, color: col, width: 1.5, dash: [5, 4] })
      const top = q.path.reduce((a, b) => (b.p > a.p ? b : a))
      markers.push({ i: top.i, pos: 'at', price: top.p, shape: 'label', color: col, text: `${q.name} · ${{ forming: 'forming', confirmed: 'broke out', target: 'hit target', failed: 'failed' }[q.status]}` })
      if (B(p, 'targets') && q.target !== null && q.breakAt !== null) segs.push({ i1: q.breakAt, p1: q.target, i2: Math.min(x.n - 1, q.breakAt + 20), p2: q.target, color: col, dash: [2, 3], text: 'Target' })
    }
    const b = (d: number) => at(x.n, all.filter(q => q.breakAt !== null && q.bias === d).map(q => q.breakAt!))
    return { plots: [], segs, markers, signals: [{ k: 'up', label: 'Bullish breakout', at: b(1) }, { k: 'dn', label: 'Bearish breakdown', at: b(-1) }] }
  },
})
add({
  id: 'auto_candles', name: 'Candlestick Patterns', short: 'Candles', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Labels more than 25 classic candlestick formations in context.', params: [bool('bull', 'Bullish'), bool('bear', 'Bearish'), bool('neutral', 'Neutral', false)], plots: [], signals: [{ k: 'up', label: 'Bullish pattern' }, { k: 'dn', label: 'Bearish pattern' }],
  calc(x, p) {
    const hits = candlePatterns(x.bars)
    return {
      plots: [],
      markers: hits.filter(q => (q.bias === 1 ? B(p, 'bull') : q.bias === -1 ? B(p, 'bear') : B(p, 'neutral'))).map(q => ({ i: q.i, pos: q.bias === -1 ? 'above' : 'below', shape: q.bias ? (q.bias === 1 ? 'up' : 'down') : 'circle', color: q.bias === 1 ? x.up : q.bias === -1 ? x.down : C.gray, text: q.name, size: 4 })),
      signals: [{ k: 'up', label: 'Bullish pattern', at: at(x.n, hits.filter(q => q.bias === 1).map(q => q.i)) }, { k: 'dn', label: 'Bearish pattern', at: at(x.n, hits.filter(q => q.bias === -1).map(q => q.i)) }],
    }
  },
})
add({
  id: 'auto_div', name: 'Auto Divergences', short: 'Divergence', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Regular and hidden divergences between price and several oscillators at once.', params: [int('str', 'Pivot strength', 5, 2, 30), bool('rsi', 'RSI'), bool('macd', 'MACD histogram'), bool('obv', 'OBV', false), bool('stoch', 'Stochastic', false), bool('hidden', 'Include hidden')], plots: [], signals: [{ k: 'up', label: 'Bullish divergence' }, { k: 'dn', label: 'Bearish divergence' }],
  calc(x, p) {
    const o = { strength: N(p, 'str'), hidden: B(p, 'hidden') }
    const d = [
      ...(B(p, 'rsi') ? divergences(x.h, x.l, ta.rsi(x.c, 14), 'RSI', o) : []), ...(B(p, 'macd') ? divergences(x.h, x.l, ta.macd(x.c).hist, 'MACD', o) : []),
      ...(B(p, 'obv') ? divergences(x.h, x.l, (() => { let s = 0; return ta.map(x.c, (c, i) => (s += i ? Math.sign(c - x.c[i - 1]) * x.v[i] : 0)) })(), 'OBV', o) : []),
      ...(B(p, 'stoch') ? divergences(x.h, x.l, ta.sma(ta.stoch(x.c, x.h, x.l, 14), 3), 'Stoch', o) : []),
    ]
    const by = new Map<string, typeof d>()
    for (const q of d) { const k = `${q.i2}:${q.bias}:${q.hidden}`; by.set(k, [...(by.get(k) ?? []), q]) }
    const segs: Seg[] = [], markers: Marker[] = []
    for (const g of by.values()) {
      const q = g[0], col = q.bias === 1 ? x.up : x.down
      segs.push({ i1: q.i1, p1: q.p1, i2: q.i2, p2: q.p2, color: col, width: 1.5, dash: q.hidden ? [4, 3] : undefined })
      markers.push({ i: q.i2, pos: q.p2 >= x.h[q.i2] ? 'above' : 'below', shape: 'none', color: col, text: `${q.hidden ? 'Hidden ' : ''}${g.map(z => z.osc).join('+')}` })
    }
    return { plots: [], segs, markers, signals: [{ k: 'up', label: 'Bullish divergence', at: at(x.n, d.filter(q => q.bias === 1).map(q => q.conf)) }, { k: 'dn', label: 'Bearish divergence', at: at(x.n, d.filter(q => q.bias === -1).map(q => q.conf)) }] }
  },
})
add({
  id: 'auto_smc', name: 'Smart Money Structure', short: 'SMC', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Break of structure, change of character, order blocks, fair value gaps and liquidity sweeps.', params: [int('len', 'Swing length', 5, 2, 50), bool('bos', 'Structure breaks'), bool('ob', 'Order blocks'), bool('fvg', 'Fair value gaps'), bool('sweep', 'Liquidity sweeps'), bool('swings', 'Swing labels', false), int('max', 'Zones kept', 5, 1, 50)], plots: [], signals: [{ k: 'bosup', label: 'Bullish BOS' }, { k: 'bosdn', label: 'Bearish BOS' }, { k: 'chup', label: 'Bullish CHoCH' }, { k: 'chdn', label: 'Bearish CHoCH' }],
  calc(x, p) {
    const m = marketStructure(x.bars, N(p, 'len')), segs: Seg[] = [], boxes: ZoneBox[] = [], markers: Marker[] = []
    const col = (d: number) => (d === 1 ? x.up : x.down)
    if (B(p, 'bos')) for (const b of m.breaks.slice(-60)) segs.push({ i1: b.from, p1: b.p, i2: b.i, p2: b.p, color: col(b.dir), width: 1, dash: b.type === 'CHoCH' ? undefined : [4, 3], text: b.type, textAt: 0.5 })
    if (B(p, 'ob')) for (const d of [1, -1]) for (const b of m.blocks.filter(q => q.dir === d && q.mitigated === null).slice(-N(p, 'max'))) boxes.push({ i1: b.i, i2: x.n - 1, p1: b.hi, p2: b.lo, fill: alpha(col(d), 0.14), stroke: alpha(col(d), 0.5), text: d === 1 ? 'Demand' : 'Supply', extend: true })
    if (B(p, 'fvg')) for (const g of fairValueGaps(x.h, x.l, x.c).filter(q => q.filled === null).slice(-N(p, 'max') * 2)) boxes.push({ i1: g.i, i2: x.n - 1, p1: g.hi, p2: g.lo, fill: alpha(C.violet, 0.12), text: 'FVG', extend: true })
    if (B(p, 'sweep')) for (const s of m.sweeps.slice(-40)) markers.push({ i: s.i, pos: s.dir === 1 ? 'below' : 'above', shape: 'cross', color: C.yellow, text: 'Sweep' })
    if (B(p, 'swings')) for (const s of m.swings.slice(-120)) markers.push({ i: s.i, pos: s.k === 1 ? 'above' : 'below', shape: 'none', color: C.gray, text: s.label })
    const s = (t: string, d: number) => at(x.n, m.breaks.filter(b => b.type === t && b.dir === d).map(b => b.i))
    return { plots: [], segs, boxes, markers, signals: [{ k: 'bosup', label: 'Bullish BOS', at: s('BOS', 1) }, { k: 'bosdn', label: 'Bearish BOS', at: s('BOS', -1) }, { k: 'chup', label: 'Bullish CHoCH', at: s('CHoCH', 1) }, { k: 'chdn', label: 'Bearish CHoCH', at: s('CHoCH', -1) }] }
  },
})
add({
  id: 'auto_fib', name: 'Auto Fib Retracement', short: 'Auto fib', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Fibonacci levels on the latest significant leg.', params: [flt('mult', 'Swing size (ATR)', 6, 2, 40, 1), bool('ext', 'Show extensions')], plots: [],
  calc(x, p) {
    const g = dominantLeg(x.h, x.l, x.c, N(p, 'mult'))
    if (!g) return { plots: [] }
    const cols = [C.gray, C.red, C.orange, C.yellow, C.green, C.aqua, C.gray]
    const pr = (f: number) => g.b.p + (g.a.p - g.b.p) * f
    const segs: Seg[] = [{ i1: g.a.i, p1: g.a.p, i2: g.b.i, p2: g.b.p, color: C.gray, dash: [3, 4] }]
    FIB_LEVELS.forEach((f, i) => segs.push({ i1: Math.min(g.a.i, g.b.i), p1: pr(f), i2: x.n - 1, p2: pr(f), color: cols[i], extend: 'right', text: String(f), textAt: 0 }))
    if (B(p, 'ext')) for (const f of [-0.272, -0.618]) segs.push({ i1: g.b.i, p1: pr(f), i2: x.n - 1, p2: pr(f), color: C.blue, dash: [4, 3], extend: 'right', text: String(1 - f), textAt: 0 })
    return { plots: [], segs, boxes: [{ i1: g.b.i, i2: x.n - 1, p1: pr(0.618), p2: pr(0.5), fill: alpha(C.yellow, 0.08), extend: true }] }
  },
})
add({
  id: 'auto_avwap', name: 'Auto Anchored VWAP', short: 'Auto AVWAP', group: 'Auto analysis', overlay: true, heavy: true, desc: 'VWAPs anchored to the latest major swing high, swing low and volume spike.', params: [int('look', 'Lookback', 300, 20, 5000)], plots: [{ k: 'hi', label: 'From high', color: C.red }, { k: 'lo', label: 'From low', color: C.aqua }, { k: 'vol', label: 'From volume peak', color: C.yellow }],
  calc(x, p) {
    const s = Math.max(0, x.n - N(p, 'look'))
    let hi = s, lo = s, vo = s
    for (let i = s; i < x.n; i++) { if (x.h[i] > x.h[hi]) hi = i; if (x.l[i] < x.l[lo]) lo = i; if (x.v[i] > x.v[vo]) vo = i }
    const f = (a: number) => { const v = vwapCalc(x, i => i === a, 0).mid; v.fill(NaN, 0, a); return v }
    return { plots: [{ k: 'hi', v: f(hi) }, { k: 'lo', v: f(lo) }, { k: 'vol', v: f(vo) }] }
  },
})
add({
  id: 'auto_signal', name: 'Confluence Signals', short: 'Confluence', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Marks bars where trend, momentum, structure and volume rules agree. A rules-based score, not a prediction.', params: [int('need', 'Votes needed (of 7)', 5, 3, 7), bool('paint', 'Colour candles by score')], plots: [], signals: [{ k: 'up', label: 'Bullish confluence' }, { k: 'dn', label: 'Bearish confluence' }],
  calc(x, p) {
    const s = confluence(x), markers: Marker[] = [], need = N(p, 'need'), up: number[] = [], dn: number[] = []
    let st = 0
    for (let i = 1; i < x.n; i++) {
      if (s[i] >= need && st !== 1) { st = 1; up.push(i); markers.push({ i, pos: 'below', shape: 'up', color: x.up, text: `+${s[i]}` }) }
      else if (s[i] <= -need && st !== -1) { st = -1; dn.push(i); markers.push({ i, pos: 'above', shape: 'down', color: x.down, text: `${s[i]}` }) }
    }
    return { plots: [], markers, barColors: B(p, 'paint') ? Array.from(s, v => (v >= 3 ? x.up : v <= -3 ? x.down : C.gray)) : undefined, signals: [{ k: 'up', label: 'Bullish confluence', at: at(x.n, up) }, { k: 'dn', label: 'Bearish confluence', at: at(x.n, dn) }] }
  },
})
/** Sum of seven ±1 votes. */
export function confluence(x: Pick<CalcCtx, 'bars' | 'n' | 'h' | 'l' | 'c' | 'v'>): Arr {
  const e20 = ta.ema(x.c, 20), e50 = ta.ema(x.c, 50), e200 = ta.ema(x.c, 200), st = ta.supertrend(x.h, x.l, x.c, 10, 3), m = ta.macd(x.c), r = ta.rsi(x.c, 14), d = ta.dmi(x.h, x.l, x.c, 14)
  const fl = ta.sma(ta.from(x.bars, b => 2 * buyVol(b) - b.v), 10)
  return ta.map(x.c, (c, i) => {
    let s = 0
    s += Math.sign(e20[i] - e50[i]) || 0
    s += Math.sign(c - e200[i]) || 0
    s += st.dir[i]
    s += Math.sign(m.hist[i]) || 0
    s += r[i] > 52 ? 1 : r[i] < 48 ? -1 : 0
    s += d.adx[i] > 20 ? Math.sign(d.plus[i] - d.minus[i]) : 0
    s += Math.sign(fl[i]) || 0
    return s
  })
}
add({
  id: 'auto_rating', name: 'Technical Rating', short: 'Rating', group: 'Auto analysis', overlay: false, heavy: true, desc: 'Average verdict of 26 moving-average and oscillator rules, from -1 to +1.', params: [], plots: [{ k: 'v', label: 'Rating', color: C.aqua, type: 'columns' }, { k: 'ma', label: 'Averages', color: C.blue, width: 1 }, { k: 'osc', label: 'Oscillators', color: C.orange, width: 1 }], signals: [{ k: 'up', label: 'Turns to buy' }, { k: 'dn', label: 'Turns to sell' }, { k: 'sup', label: 'Turns to strong buy' }, { k: 'sdn', label: 'Turns to strong sell' }],
  calc(x) {
    const r = technicalRating(x.h, x.l, x.c, x.v), a = ta.crosses(r.all, 0.1), b = ta.crosses(r.all, -0.1), s = ta.crosses(r.all, 0.5), w = ta.crosses(r.all, -0.5)
    const e = r.all[x.n - 1]
    return { plots: [{ k: 'v', v: r.all, colors: Array.from(r.all, v => alpha(v > 0.1 ? x.up : v < -0.1 ? x.down : C.gray, Math.abs(v) > 0.5 ? 0.95 : 0.5)) }, { k: 'ma', v: r.ma }, { k: 'osc', v: r.osc }], range: [-1, 1], hlines: [{ v: 0.5 }, { v: 0 }, { v: -0.5 }], table: [[{ text: ratingLabel(e), bold: true, color: e > 0.1 ? x.up : e < -0.1 ? x.down : C.gray }]], signals: [{ k: 'up', label: 'Turns to buy', at: a.up }, { k: 'dn', label: 'Turns to sell', at: b.down }, { k: 'sup', label: 'Turns to strong buy', at: s.up }, { k: 'sdn', label: 'Turns to strong sell', at: w.down }] }
  },
})
add({
  id: 'auto_regime', name: 'Market Regime', short: 'Regime', group: 'Auto analysis', overlay: true, heavy: true, desc: 'Shades the background by uptrend, downtrend or range.', params: [int('len', 'Length', 50, 10, 400), flt('th', 'ADX threshold', 20, 5, 60, 1)], plots: [], signals: [{ k: 'up', label: 'Uptrend begins' }, { k: 'dn', label: 'Downtrend begins' }, { k: 'range', label: 'Range begins' }],
  calc(x, p) {
    const e = ta.ema(x.c, N(p, 'len')), { adx } = ta.dmi(x.h, x.l, x.c, 14), r = Array.from(e, (v, i) => (i < 5 || Number.isNaN(adx[i]) || Number.isNaN(e[i - 5]) ? 0 : adx[i] < N(p, 'th') ? 0 : Math.sign(v - e[i - 5]) === Math.sign(x.c[i] - v) ? Math.sign(v - e[i - 5]) : 0))
    const ev = (d: number) => at(x.n, r.map((v, i) => (i && v === d && r[i - 1] !== d ? i : -1)))
    return { plots: [], bg: r.map(v => (v === 1 ? alpha(x.up, 0.09) : v === -1 ? alpha(x.down, 0.09) : null)), signals: [{ k: 'up', label: 'Uptrend begins', at: ev(1) }, { k: 'dn', label: 'Downtrend begins', at: ev(-1) }, { k: 'range', label: 'Range begins', at: ev(0) }] }
  },
})

add({
  id: 'auto_range', name: 'Expected Range', short: 'Expected range', group: 'Auto analysis', overlay: true, heavy: true, real: true, own: true,
  desc: 'Where the price is likely to be over the next bars, judged by how much it usually moves. In about 8 of 10 past cases it ended inside the wide area, in 5 of 10 inside the narrow one. It says nothing about the direction.',
  params: [int('steps', 'Bars ahead', 20, 1, 120), int('back', 'Start this many bars ago', 0, 0, 5000)], plots: [],
  calc(x, p) {
    const i = x.n - 1 - N(p, 'back'), w = pace(x.bars, x.ms, x.c, x.done)
    if (i < 0 || !(w.over(i, 1) > 0)) return { plots: [] }
    const r = Array.from({ length: N(p, 'steps') }, (_, k) => ahead(w, x.c[i], i, k + 1)), g = (k: number) => r.map(q => q[k])
    return { plots: [], cones: [{ i, p: x.c[i], color: C.blue, layers: [{ lo: g(0), hi: g(3), fill: alpha(C.blue, 0.13) }, { lo: g(1), hi: g(2), fill: alpha(C.blue, 0.2) }] }] }
  },
})
const SHOW = [{ v: 'all', label: 'All of them' }, ...RULES.map(r => ({ v: r.id, label: r.name }))]
add({
  id: 'auto_rules', name: 'Tested Signals', short: 'Signals', group: 'Auto analysis', overlay: true, heavy: true, real: true,
  desc: 'Marks the signals that the Market page tests on past prices. Most of them are no better than chance, so look at their record first.',
  params: [{ k: 'rule', label: 'Signal', type: 'select', def: 'all', options: SHOW }], plots: [], signals: RULES.map(r => ({ k: r.id, label: r.name })),
  calc(x, p) {
    const hits = findRules(x.bars), only = S(p, 'rule'), by = new Map<number, string[]>(), markers: Marker[] = []
    for (const r of RULES) if (only === 'all' || only === r.id) for (const i of hits[r.id]) { const k = i * r.dir; by.set(k, [...(by.get(k) ?? []), r.name]) }
    for (const [k, names] of [...by].sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]))) markers.push({ i: Math.abs(k), pos: k > 0 ? 'below' : 'above', shape: k > 0 ? 'up' : 'down', color: k > 0 ? x.up : x.down, text: only === 'all' ? (names.length > 1 ? `${names.length} signals` : names[0]) : undefined })
    // With a single signal the name once is enough, at the newest one.
    if (only !== 'all' && markers.length) markers[markers.length - 1].text = ruleById.get(only)?.name
    return { plots: [], markers, signals: RULES.map(r => ({ k: r.id, label: r.name, at: at(x.n, hits[r.id]) })) }
  },
})

export const INDICATORS = list
export const indicatorById = new Map(list.map(d => [d.id, d]))

/* ================================================================= Running them */

export const SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume']

export function makeCtx(bars: Bar[], opt: { ms: number; done?: boolean; up?: string; down?: string; view?: [number, number]; extra?: Map<string, Arr>; days?: CalcCtx['days'] }): CalcCtx {
  const n = bars.length
  const t = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n), hl2 = new Float64Array(n), hlc3 = new Float64Array(n), ohlc4 = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const b = bars[i]
    t[i] = b.t; o[i] = b.o; h[i] = b.h; l[i] = b.l; c[i] = b.c; v[i] = b.v
    hl2[i] = (b.h + b.l) / 2; hlc3[i] = (b.h + b.l + b.c) / 3; ohlc4[i] = (b.o + b.h + b.l + b.c) / 4
  }
  const map: Record<string, Arr> = { close: c, open: o, high: h, low: l, hl2, hlc3, ohlc4, volume: v }
  return { bars, done: !!opt.done, n, t, o, h, l, c, v, hl2, hlc3, ohlc4, ms: opt.ms, days: opt.days, up: opt.up ?? '#26a69a', down: opt.down ?? '#ef5350', view: opt.view, src: name => map[name] ?? opt.extra?.get(name) ?? c }
}

export function defaults(def: { params: ParamDef[] }): Params {
  return Object.fromEntries(def.params.map(p => [p.k, p.def]))
}

/**
 * Evaluate an indicator on a higher timeframe and project it onto the chart's bars.
 * With `wait`, a bar only sees the last *closed* higher bar, so history never shows values
 * that were not yet known.
 */
export function projectHTF(out: IndicatorOutput, htf: Bar[], bars: Bar[], wait: boolean): IndicatorOutput {
  const idx = new Int32Array(bars.length)
  let j = -1
  for (let i = 0; i < bars.length; i++) {
    while (j + 1 < htf.length && htf[j + 1].t <= bars[i].t) j++
    idx[i] = j
  }
  const pick = (i: number) => {
    const k = idx[i]
    if (!wait) return k
    const closes = i === bars.length - 1 || idx[i + 1] !== k
    return closes && i < bars.length - 1 ? k : k - 1
  }
  const first = (k: number) => { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (idx[m] < k) lo = m + 1; else hi = m } return Math.min(bars.length - 1, lo) }
  const ser = (v: Arr) => { const r = ta.arr(bars.length); for (let i = 0; i < r.length; i++) { const k = pick(i); if (k >= 0) r[i] = v[k] } return r }
  const cols = (v?: (string | null)[]) => v && Array.from({ length: bars.length }, (_, i) => v[pick(i)] ?? null)
  return {
    ...out,
    plots: out.plots.map(p => ({ ...p, v: ser(p.v), colors: cols(p.colors) })),
    bg: cols(out.bg), barColors: cols(out.barColors),
    markers: out.markers?.map(m => ({ ...m, i: first(m.i) })),
    segs: out.segs?.map(s => ({ ...s, i1: first(s.i1), i2: first(s.i2) })),
    boxes: out.boxes?.map(s => ({ ...s, i1: first(s.i1), i2: first(s.i2) })),
    profiles: out.profiles?.map(s => ({ ...s, i1: first(s.i1), i2: first(s.i2) })),
    // Its steps are bars of the higher timeframe, which do not fit this chart.
    cones: undefined,
    signals: out.signals?.map(s => { const r = new Uint8Array(bars.length); s.at.forEach((v, k) => { if (v) r[wait ? Math.max(0, first(k + 1) - 1) : first(k)] = 1 }); return { ...s, at: r } }),
  }
}

export type { Fill }
