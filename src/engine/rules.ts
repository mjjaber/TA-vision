/**
 * The signals that are tested on past prices. Every rule says on which bars it was complete, using only that bar and
 * the ones before it. A test in tests/study.test.ts cuts the history at many points to prove it.
 */
import { candlePatterns, chartPatterns, divergences, marketStructure, technicalRating } from './auto'
import * as ta from './ta'
import type { Arr, Bar } from './types'

export type Group = 'Trend' | 'Breakout' | 'Reversal' | 'Momentum' | 'Volume' | 'Candles' | 'Patterns'
export interface Rule { id: string; name: string; /** what traders read into it */ dir: 1 | -1; group: Group; text: string }

const R = (group: Group, id: string, dir: 1 | -1, name: string, text: string): Rule => ({ id, name, dir, group, text })
export const RULES: Rule[] = [
  R('Trend', 'golden', 1, 'Golden cross', 'The 50-bar average rises above the 200-bar average.'),
  R('Trend', 'death', -1, 'Death cross', 'The 50-bar average falls below the 200-bar average.'),
  R('Trend', 'over200', 1, 'Back above the 200 average', 'The close rises above the 200-bar average after at least 20 bars below it.'),
  R('Trend', 'under200', -1, 'Lost the 200 average', 'The close falls below the 200-bar average after at least 20 bars above it.'),
  R('Trend', 'st_up', 1, 'Supertrend turns up', 'Supertrend with 10 bars and a factor of 3 flips to an uptrend.'),
  R('Trend', 'st_dn', -1, 'Supertrend turns down', 'Supertrend with 10 bars and a factor of 3 flips to a downtrend.'),
  R('Trend', 'pullback', 1, 'Pullback in an uptrend', 'The averages of 20, 50 and 200 bars are in rising order, and the low touches the 20-bar average for the first time in 10 bars while the close holds above it.'),
  R('Trend', 'rally', -1, 'Rally in a downtrend', 'The averages of 20, 50 and 200 bars are in falling order, and the high touches the 20-bar average for the first time in 10 bars while the close stays below it.'),
  R('Trend', 'choch_up', 1, 'Structure turns up', 'After lower lows, the close breaks above the last swing high.'),
  R('Trend', 'choch_dn', -1, 'Structure turns down', 'After higher highs, the close breaks below the last swing low.'),
  R('Breakout', 'high50', 1, 'New 50-bar high', 'The close is the highest of 50 bars, for the first time in 20 bars.'),
  R('Breakout', 'low50', -1, 'New 50-bar low', 'The close is the lowest of 50 bars, for the first time in 20 bars.'),
  R('Breakout', 'high250', 1, 'New 1-year high', 'The close is the highest of 250 bars, for the first time in 40 bars.'),
  R('Breakout', 'low250', -1, 'New 1-year low', 'The close is the lowest of 250 bars, for the first time in 40 bars.'),
  R('Breakout', 'sq_up', 1, 'Squeeze breaks upward', 'After at least 5 quiet bars with the Bollinger Bands inside the Keltner Channel, the bands open up while momentum is positive.'),
  R('Breakout', 'sq_dn', -1, 'Squeeze breaks downward', 'After at least 5 quiet bars with the Bollinger Bands inside the Keltner Channel, the bands open up while momentum is negative.'),
  R('Momentum', 'macd_up', 1, 'MACD crosses up', 'MACD with 12, 26 and 9 bars crosses above its signal line while below zero.'),
  R('Momentum', 'macd_dn', -1, 'MACD crosses down', 'MACD with 12, 26 and 9 bars crosses below its signal line while above zero.'),
  R('Momentum', 'rate_up', 1, 'Rating turns to Strong buy', 'The rating of 26 averages and oscillators rises above 0.5 for the first time in 10 bars.'),
  R('Momentum', 'rate_dn', -1, 'Rating turns to Strong sell', 'The rating of 26 averages and oscillators falls below -0.5 for the first time in 10 bars.'),
  R('Reversal', 'rsi_up', 1, 'RSI leaves oversold', 'RSI with 14 bars rises back above 30.'),
  R('Reversal', 'rsi_dn', -1, 'RSI leaves overbought', 'RSI with 14 bars falls back below 70.'),
  R('Reversal', 'dip', 1, 'Sharp dip in an uptrend', 'RSI with 2 bars drops below 5 while the close is above its 200-bar average.'),
  R('Reversal', 'pop', -1, 'Sharp jump in a downtrend', 'RSI with 2 bars rises above 95 while the close is below its 200-bar average.'),
  R('Reversal', 'bb_up', 1, 'Back inside the lower band', 'The close returns into the Bollinger Bands after a close below them.'),
  R('Reversal', 'bb_dn', -1, 'Back inside the upper band', 'The close returns into the Bollinger Bands after a close above them.'),
  R('Reversal', 'div_up', 1, 'Bullish RSI divergence', 'Price makes a lower low while RSI makes a higher low.'),
  R('Reversal', 'div_dn', -1, 'Bearish RSI divergence', 'Price makes a higher high while RSI makes a lower high.'),
  R('Volume', 'gap_up', 1, 'Gap up on heavy volume', 'The open is more than one average range above the last close, the gap stays open, and volume is at least twice the average.'),
  R('Volume', 'gap_dn', -1, 'Gap down on heavy volume', 'The open is more than one average range below the last close, the gap stays open, and volume is at least twice the average.'),
  R('Volume', 'thrust_up', 1, 'Big rise on heavy volume', 'The price rises by more than two average ranges in one bar, on at least twice the average volume.'),
  R('Volume', 'thrust_dn', -1, 'Big fall on heavy volume', 'The price falls by more than two average ranges in one bar, on at least twice the average volume.'),
  R('Candles', 'c_hammer', 1, 'Hammer', 'After a fall, a small body with a long lower shadow.'),
  R('Candles', 'c_star', -1, 'Shooting star', 'After a rise, a small body with a long upper shadow.'),
  R('Candles', 'c_beng', 1, 'Bullish engulfing', 'After a fall, a rising body that covers the falling body before it.'),
  R('Candles', 'c_seng', -1, 'Bearish engulfing', 'After a rise, a falling body that covers the rising body before it.'),
  R('Candles', 'c_mstar', 1, 'Morning star', 'A large falling body, a small one, then a rise beyond the middle of the first.'),
  R('Candles', 'c_estar', -1, 'Evening star', 'A large rising body, a small one, then a fall beyond the middle of the first.'),
  R('Candles', 'c_3ws', 1, 'Three white soldiers', 'Three large rising bodies in a row.'),
  R('Candles', 'c_3bc', -1, 'Three black crows', 'Three large falling bodies in a row.'),
  R('Patterns', 'p_db', 1, 'Double or triple bottom', 'Two or three lows at the same price, then a close above the high between them.'),
  R('Patterns', 'p_dt', -1, 'Double or triple top', 'Two or three highs at the same price, then a close below the low between them.'),
  R('Patterns', 'p_ihs', 1, 'Inverse head and shoulders', 'Three lows with the middle one deepest, then a close above the neckline.'),
  R('Patterns', 'p_hs', -1, 'Head and shoulders', 'Three highs with the middle one highest, then a close below the neckline.'),
  R('Patterns', 'p_tri_up', 1, 'Triangle or wedge breaks upward', 'Highs and lows move closer together, then the price closes above the upper line.'),
  R('Patterns', 'p_tri_dn', -1, 'Triangle or wedge breaks downward', 'Highs and lows move closer together, then the price closes below the lower line.'),
  R('Patterns', 'p_flag_up', 1, 'Bull flag breaks upward', 'A steep rise, a small drift lower between parallel lines, then a close above the upper line.'),
  R('Patterns', 'p_flag_dn', -1, 'Bear flag breaks downward', 'A steep fall, a small drift higher between parallel lines, then a close below the lower line.'),
]
export const ruleById = new Map(RULES.map(r => [r.id, r]))

const CANDLES: Record<string, string> = { Hammer: 'c_hammer', 'Shooting star': 'c_star', 'Bullish engulfing': 'c_beng', 'Bearish engulfing': 'c_seng', 'Morning star': 'c_mstar', 'Morning doji star': 'c_mstar', 'Evening star': 'c_estar', 'Evening doji star': 'c_estar', 'Three white soldiers': 'c_3ws', 'Three black crows': 'c_3bc' }
const shape = (name: string, up: boolean) => /^(Double|Triple) bottom/.test(name) ? 'p_db' : /^(Double|Triple) top/.test(name) ? 'p_dt' : name === 'Inverse head and shoulders' ? 'p_ihs' : name === 'Head and shoulders' ? 'p_hs'
  : /triangle|wedge/.test(name) ? (up ? 'p_tri_up' : 'p_tri_dn') : name === 'Bull flag' && up ? 'p_flag_up' : name === 'Bear flag' && !up ? 'p_flag_dn' : ''

/** Bars at which each rule was complete, oldest first. */
export type Hits = Record<string, number[]>
export function findRules(bars: Bar[]): Hits {
  const n = bars.length, f = (g: (b: Bar) => number) => ta.from(bars, g), o = f(b => b.o), h = f(b => b.h), l = f(b => b.l), c = f(b => b.c), v = f(b => b.v)
  const out: Hits = Object.fromEntries(RULES.map(r => [r.id, []]))
  /** Only the first bar counts when a condition comes back within `rest` bars. */
  const when = (id: string, test: (i: number) => boolean, rest = 1) => { let last = -Infinity; for (let i = 1; i < n; i++) if (test(i)) { if (i - last > rest) out[id].push(i); last = i } }
  const s20 = ta.sma(c, 20), s50 = ta.sma(c, 50), s200 = ta.sma(c, 200), atr = ta.atr(h, l, c, 14), dev = ta.stdev(c, 20), av = ta.sma(v, 20)
  const cross = (id: string, a: Arr, b: Arr | number, up: boolean, also: (i: number) => boolean = () => true) => when(id, i => (up ? ta.crossOver(a, b, i) : ta.crossUnder(a, b, i)) && also(i), 0)
  cross('golden', s50, s200, true); cross('death', s50, s200, false)
  // Bars in a row on one side of the long average, up to the bar before.
  const side = new Int32Array(n)
  for (let i = 1; i < n; i++) side[i] = c[i - 1] > s200[i - 1] ? Math.max(1, side[i - 1] + 1) : c[i - 1] < s200[i - 1] ? Math.min(-1, side[i - 1] - 1) : 0
  when('over200', i => side[i] <= -20 && c[i] > s200[i], 0); when('under200', i => side[i] >= 20 && c[i] < s200[i], 0)
  const st = ta.supertrend(h, l, c, 10, 3).dir
  when('st_up', i => st[i] === 1 && st[i - 1] === -1, 0); when('st_dn', i => st[i] === -1 && st[i - 1] === 1, 0)
  when('pullback', i => s20[i] > s50[i] && s50[i] > s200[i] && l[i] <= s20[i] && c[i] > s20[i], 10)
  when('rally', i => s20[i] < s50[i] && s50[i] < s200[i] && h[i] >= s20[i] && c[i] < s20[i], 10)
  for (const b of marketStructure(bars, 5).breaks) if (b.type === 'CHoCH') out[b.dir === 1 ? 'choch_up' : 'choch_dn'].push(b.i)
  const hi = (k: number) => ta.highest(c, k), lo = (k: number) => ta.lowest(c, k), h50 = hi(50), l50 = lo(50), h250 = hi(250), l250 = lo(250)
  when('high50', i => c[i] === h50[i], 20); when('low50', i => c[i] === l50[i], 20); when('high250', i => c[i] === h250[i], 40); when('low250', i => c[i] === l250[i], 40)
  const kc = ta.ema(ta.trueRange(h, l, c), 20), mom = ta.linreg(ta.zip(c, ta.zip(ta.zip(ta.highest(h, 20), ta.lowest(l, 20), (x, y) => (x + y) / 2), s20, (x, y) => (x + y) / 2), (x, y) => x - y), 20).value
  let quiet = 0
  for (let i = 1; i < n; i++) { const on = 2 * dev[i] < 1.5 * kc[i]; if (on) quiet++; else { if (quiet >= 5 && mom[i]) out[mom[i] > 0 ? 'sq_up' : 'sq_dn'].push(i); quiet = 0 } }
  const m = ta.macd(c)
  cross('macd_up', m.line, m.signal, true, i => m.line[i] < 0); cross('macd_dn', m.line, m.signal, false, i => m.line[i] > 0)
  const rate = technicalRating(h, l, c, v).all, r14 = ta.rsi(c, 14), r2 = ta.rsi(c, 2)
  when('rate_up', i => i >= 200 && rate[i] > 0.5, 10); when('rate_dn', i => i >= 200 && rate[i] < -0.5, 10)
  cross('rsi_up', r14, 30, true); cross('rsi_dn', r14, 70, false)
  when('dip', i => r2[i] < 5 && c[i] > s200[i], 3); when('pop', i => r2[i] > 95 && c[i] < s200[i], 3)
  const bu = ta.zip(s20, dev, (x, y) => x + 2 * y), bd = ta.zip(s20, dev, (x, y) => x - 2 * y)
  cross('bb_up', c, bd, true); cross('bb_dn', c, bu, false)
  for (const d of divergences(h, l, r14, 'RSI', { hidden: false })) out[d.bias === 1 ? 'div_up' : 'div_dn'].push(d.conf)
  const heavy = (i: number) => av[i - 1] > 0 && v[i] >= 2 * av[i - 1]
  when('gap_up', i => heavy(i) && o[i] - c[i - 1] > atr[i - 1] && l[i] > c[i - 1], 0); when('gap_dn', i => heavy(i) && c[i - 1] - o[i] > atr[i - 1] && h[i] < c[i - 1], 0)
  when('thrust_up', i => heavy(i) && c[i] - c[i - 1] > 2 * atr[i - 1], 0); when('thrust_dn', i => heavy(i) && c[i - 1] - c[i] > 2 * atr[i - 1], 0)
  for (const k of candlePatterns(bars)) { const id = CANDLES[k.name]; if (id) out[id].push(k.i) }
  for (const p of chartPatterns(h, l, c, { lookback: n, all: true })) if (p.breakAt !== null) { const id = shape(p.name, p.bias === 1); if (id) out[id].push(p.breakAt) }
  for (const id in out) if (id[0] === 'p' || id.startsWith('div')) out[id] = [...new Set(out[id])].sort((a, b) => a - b)
  return out
}
