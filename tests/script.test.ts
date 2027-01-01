import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runScript } from '../src/engine/script/run'
import { ScriptError } from '../src/engine/script/parser'
import { defaults, indicatorById, makeCtx, projectHTF } from '../src/engine/indicators'
import { aggregate, iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'

const fx = JSON.parse(readFileSync(new URL('./fixtures/talib.json', import.meta.url), 'utf8'))
const bars: Bar[] = fx.c.map((c: number, i: number) => ({ t: i * 36e5, o: fx.o[i], h: fx.h[i], l: fx.l[i], c, v: fx.v[i] }))
const ctx = makeCtx(bars, { ms: 36e5 })
const run = (s: string, o = {}) => runScript(s, bars, { ms: 36e5, symbol: 'X:ABC', interval: '1h', ...o })
const ind = (id: string, k: string, p = {}) => { const d = indicatorById.get(id)!; return d.calc(ctx, { ...defaults(d), ...p }).plots.find(x => x.k === k)!.v }
const same = (a: Float64Array, b: Float64Array, from = 0) => { let n = 0; for (let i = from; i < a.length; i++) { if (Number.isNaN(b[i])) { expect(Number.isNaN(a[i]), `bar ${i}`).toBe(true); continue } n++; expect(Math.abs(a[i] - b[i]), `bar ${i}: ${a[i]} vs ${b[i]}`).toBeLessThan(1e-6 * Math.max(1, Math.abs(b[i]))) } expect(n).toBeGreaterThan(50) }
const line = (src: string, k = 0) => run(`//@version=5\nindicator("t")\n${src}`).out.plots[k].v

describe('script functions agree with the built-in indicators', () => {
  const pairs: [string, Float64Array][] = [
    ['plot(ta.sma(close, 20))', ind('sma', 'v')], ['plot(ta.ema(close, 20))', ind('ema', 'v')], ['plot(ta.wma(close, 20))', ind('wma', 'v')], ['plot(ta.hma(close, 20))', ind('hma', 'v')],
    ['plot(ta.rma(close, 20))', ind('rma', 'v')], ['plot(ta.vwma(close, 20))', ind('vwma', 'v')], ['plot(ta.rsi(close, 14))', ind('rsi', 'v')], ['plot(ta.atr(14))', ind('atr', 'v')],
    ['[m, s, h] = ta.macd(close, 12, 26, 9)\nplot(h)', ind('macd', 'hist')], ['[m, u, l] = ta.bb(close, 20, 2)\nplot(u)', ind('bb', 'up')],
    ['plot(ta.sma(ta.stoch(close, high, low, 14), 3))', ind('stoch', 'k')], ['plot(ta.cci(hlc3, 20))', ind('cci', 'v')], ['plot(ta.mfi(hlc3, 14))', ind('mfi', 'v')],
    ['[p, m, a] = ta.dmi(14, 14)\nplot(a)', ind('adx', 'adx')], ['[s, d] = ta.supertrend(3, 10)\nplot(s)', ind('supertrend', 'v')], ['plot(ta.sar(0.02, 0.02, 0.2))', ind('psar', 'v')],
    ['plot(ta.linreg(close, 25, 0))', ind('lsma', 'v')], ['plot(ta.highest(20))', ind('donchian', 'up')], ['plot(ta.lowest(low, 20))', ind('donchian', 'dn')], ['plot(ta.alma(close, 9, 0.85, 6))', ind('alma', 'v')],
    ['plot(ta.vwap)', ind('vwap', 'mid')], ['plot(ta.wpr(14))', ind('willr', 'v')], ['plot(ta.cmo(close, 9))', ind('cmo', 'v')], ['plot(ta.roc(close, 9))', ind('roc', 'v')],
  ]
  for (const [s, v] of pairs) it(s.split('\n').pop()!, () => same(line(s), v, s.includes('vwap') ? 1 : 0))
})

describe('language', () => {
  it('hand-written EMA with var and := matches ta.ema after warm-up', () => {
    const v = line(`len = 10\nalpha = 2 / (len + 1)\nvar float e = na\ne := na(e[1]) ? close : alpha * close + (1 - alpha) * nz(e[1])\nplot(e)`)
    const w = ind('ema', 'v', { len: 10 })
    for (let i = 250; i < 400; i++) expect(Math.abs(v[i] - w[i])).toBeLessThan(1e-6)
  })
  it('gives each call of a user function its own history', () => {
    const r = run(`indicator("t")\nsmooth(src, len) =>\n    var float s = na\n    s := na(s) ? src : s + (src - s) / len\n    s\nplot(smooth(close, 5))\nplot(smooth(close, 50))\nplot(smooth(close, 5))`)
    const [a, b, c] = r.out.plots.map(p => p.v)
    expect(a[300]).not.toBe(b[300])
    expect(a[300]).toBe(c[300])
  })
  it('handles if / else if / else, loops, switch, break and compound assignment', () => {
    expect(line(`x = if close > open\n    1\nelse if close < open\n    -1\nelse\n    0\nplot(x)`)[5]).toBe(Math.sign(bars[5].c - bars[5].o))
    expect(line(`s = 0.0\nfor i = 0 to 4\n    s += close[i]\nplot(s / 5)`)[100]).toBeCloseTo(ind('sma', 'v', { len: 5 })[100], 9)
    expect(line(`s = 0\nfor i = 0 to 100\n    if i == 7\n        break\n    if i % 2 == 0\n        continue\n    s := s + i\nplot(s)`)[3]).toBe(1 + 3 + 5)
    expect(line(`m = "b"\nv = switch m\n    "a" => 1\n    "b" => 2\n    => 3\nplot(v)`)[3]).toBe(2)
    expect(line(`k = 0\nwhile k < 10\n    k += 3\nplot(k)`)[0]).toBe(12)
  })
  it('supports one-line functions, tuples, arrays, methods and wrapped lines', () => {
    expect(line(`f(a, b = 2) => a * b\nplot(f(3) + f(3, b = 5))`)[0]).toBe(21)
    expect(line(`g(x) =>\n    [x + 1, x * 2]\n[p, q] = g(4)\nplot(p + q)`)[0]).toBe(13)
    expect(line(`a = array.new_float(0)\nfor i = 1 to 4\n    a.push(i)\nt = 0.0\nfor v in a\n    t += v\nplot(t + array.size(a))`)[0]).toBe(14)
    expect(line(`x = close > 0 ?\n     1 :\n     2\ny = (1 +\n  2)\nplot(x + y)`)[0]).toBe(4)
    expect(line(`c = true\n  and false\nplot(c ? 1 : 2)`)[0]).toBe(2)
  })
  it('accepts old unprefixed names', () => same(run(`//@version=4\nstudy("old", overlay=true)\nplot(sma(close, 20))`).out.plots[0].v, ind('sma', 'v')))
  it('reads inputs and applies overrides', () => {
    const s = `indicator("t")\nlen = input.int(20, "Length", minval=1)\nsrc = input.source(close, "Source")\nplot(ta.sma(src, len))`
    expect(run(s).params.map(p => [p.k, p.type, p.def])).toEqual([['Length', 'int', 20], ['Source', 'source', 'close']])
    same(run(s, { params: { Length: 5, Source: 'hl2' } }).out.plots[0].v, ind('sma', 'v', { len: 5, src: 'hl2' }))
  })
  it('requests a higher timeframe without looking ahead', () => {
    const d = indicatorById.get('sma')!, h = aggregate(bars, iv('4h'))
    const want = projectHTF(d.calc(makeCtx(h, { ms: 144e5 }), { len: 5, src: 'close' }), h, bars, true).plots[0].v
    same(line(`plot(request.security(syminfo.tickerid, "4h", ta.sma(close, 5)))`), want)
    same(line(`htf(len) => request.security(syminfo.tickerid, "4h", ta.sma(close, len))\nplot(htf(5))\nplot(htf(9))`), want)
  })
  it('emits shapes, fills, alerts and colours', () => {
    const r = run(`indicator("t", overlay=true)\na = ta.ema(close, 5)\nb = ta.ema(close, 20)\np1 = plot(a, "A", color=a > b ? color.green : color.red)\np2 = plot(b)\nfill(p1, p2, color=color.new(color.blue, 80))\nup = ta.crossover(a, b)\nplotshape(up, style=shape.triangleup, location=location.belowbar, color=color.lime, text="Go")\nalertcondition(up, "Cross up", "x")\nbgcolor(up ? color.new(color.green, 90) : na)\nhline(50)`)
    expect(r.overlay).toBe(true)
    const n = r.out.signals![0].at.reduce((x, y) => x + y, 0)
    expect(n).toBeGreaterThan(3)
    expect(r.out.markers!.length).toBe(n)
    expect(r.out.markers![0]).toMatchObject({ pos: 'below', shape: 'up', text: 'Go' })
    expect(r.out.fills![0].color).toBe('rgba(41,98,255,0.2)')
    expect(r.out.plots[0].colors![100]).toMatch(/#(4caf50|ff5252)/)
  })
  it('reports errors with the right line', () => {
    const e = (s: string) => { try { run(s); return null } catch (x) { return x as ScriptError } }
    expect(e('indicator("t")\nplot(foo)')).toMatchObject({ line: 2, message: '"foo" is not defined' })
    expect(e('indicator("t")\n\nx = ta.nope(1)')).toMatchObject({ line: 3 })
    expect(e('indicator("t")\nplot((1 + 2)\n')).toBeInstanceOf(ScriptError)
    expect(e('plot(close)')!.message).toMatch(/Start the script/)
    expect(e('indicator("t")\nx := 1')!.message).toMatch(/not defined yet/)
    expect(e('indicator("t")\nf(x) => f(x)\nplot(f(1))')!.message).toMatch(/Recursion/)
  })
  it('stops runaway loops', () => expect(() => run('indicator("t")\nx = 0\nwhile true\n    x += 1', { budget: 200 })).toThrow(/too long/))
  it('cannot reach JavaScript', () => {
    expect(line('a = array.new_float(1, 5)\nplot(na(array.get(a, "constructor")) ? 1 : 0)')[0]).toBe(1)
    for (const s of ['plot(constructor)', 'plot(window)', 'x = array.new_float(1)\nx.constructor("a")', 'plot(close.constructor)', 'plot(__proto__)', 'toString()', 'constructor("return 1")', 'x = color.constructor', 'x = ta.constructor', 'hasOwnProperty(1)', 'x = syminfo.constructor', 'x = math.constructor']) expect(() => run(`indicator("t")\n${s}`)).toThrow(ScriptError)
  })
})

describe('strategies', () => {
  it('fills market orders at the next open', () => {
    const r = run(`strategy("s", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1)\nif bar_index == 10\n    strategy.entry("L", strategy.long)\nif bar_index == 20\n    strategy.close("L")`).backtest!
    expect(r.trades).toHaveLength(1)
    expect(r.trades[0]).toMatchObject({ i1: 11, p1: bars[11].o, i2: 21, p2: bars[21].o, dir: 1 })
    expect(r.trades[0].pnl).toBeCloseTo(bars[21].o - bars[11].o, 9)
    expect(r.stats.net).toBeCloseTo(bars[21].o - bars[11].o, 9)
  })
  it('keeps a bracket placed together with a reversing entry', () => {
    const r = run(`strategy("s", default_qty_type=strategy.fixed, default_qty_value=1)\nif bar_index == 10\n    strategy.entry("L", strategy.long)\nif bar_index == 12\n    strategy.entry("S", strategy.short)\n    strategy.exit("x", stop=close * 1.0001, limit=close * 0.5)`).backtest!
    expect(r.trades[0].why).toBe('Reversed')
    expect(r.trades[1].why).toBe('Stop loss')
  })
  const strat = (body: string, head = 'default_qty_type=strategy.fixed, default_qty_value=10') => run(`strategy("s", ${head})\n${body}`).backtest!
  it('closes part of a position by quantity or percent', () => {
    const r = strat('if bar_index == 10\n    strategy.entry("L", strategy.long)\nif bar_index == 20\n    strategy.close("L", qty_percent=40)\nif bar_index == 30\n    strategy.close("L", qty=1)\nif bar_index == 40\n    strategy.close("other")\nif bar_index == 50\n    strategy.close_all()')
    expect(r.trades.map(t => [t.i2, t.qty])).toEqual([[21, 4], [31, 1], [51, 5]])
  })
  it('obeys a condition given to strategy.close', () => {
    for (const c of ['strategy.close("L", bar_index == 20)', 'strategy.close("L", when=bar_index == 20)']) expect(strat(`if bar_index == 10\n    strategy.entry("L", strategy.long)\n${c}`).trades.map(t => t.i2), c).toEqual([21])
  })
  it('counts profit and loss ticks from the entry price', () => {
    const r = strat('if bar_index == 10\n    strategy.entry("L", strategy.long)\nstrategy.exit("x", "L", profit=1, loss=1000000)'), t = r.trades[0]
    expect(t.why).toBe('Take profit'); expect(t.p2).toBeGreaterThan(t.p1)
  })
  it('refuses order calls in an indicator', () => expect(() => run('indicator("t")\nstrategy.entry("L", strategy.long)')).toThrow(/strategy\(/))
})

describe('limits', () => {
  const timed = (src: string, budget = 200) => { const t = Date.now(); expect(() => run(src, { budget }), src).toThrow(); return Date.now() - t }
  it('stops scripts that never end, soon after their time is up', () => {
    const long = ['indicator("t")\nwhile true\n    x = 1', 'indicator("t")\nfor i = 0 to 1e9\n    x = ta.sma(close, 5)', 'indicator("t")\na = array.new_float(100000, 1)\nwhile true\n    x = array.sum(a)', `indicator("t")\nf0(x) => x + 1\n${Array.from({ length: 30 }, (_, k) => `f${k + 1}(x) => f${k}(x) + f${k}(x)`).join('\n')}\nplot(f30(1))`]
    for (const s of long) expect(timed(s), s.slice(0, 80)).toBeLessThan(1500)
  })
  it('caps arrays and text', () => {
    for (const s of ['a = array.new_float(1e9, 0)', 'a = array.from(1)\nwhile true\n    array.unshift(a, 1)', 'a = array.from(1)\nwhile true\n    array.insert(a, 0, 1)']) expect(() => run(`indicator("t")\n${s}`, { budget: 20000 }), s).toThrow(/too large/)
    expect(() => run('indicator("t")\nvar s = "ab"\ns := s + s')).toThrow(/too long/)
  })
})
