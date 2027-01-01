import * as ta from './ta'
import { CondEval, type Cond } from './conditions'
import { confluence, makeCtx } from './indicators'
import { marketStructure } from './auto'
import type { Days } from './since'
import type { Bar, CalcCtx, ParamDef, Params } from './types'

export interface BacktestSettings {
  capital: number
  /** percent: % of equity per entry. cash: fixed money. units: fixed quantity. */
  sizeMode: 'percent' | 'cash' | 'units'
  size: number
  /** Percent per side. */
  commission: number
  slippage: number
  side: 'both' | 'long' | 'short'
  /** Percent from entry; 0 disables. */
  sl: number
  tp: number
  trail: number
  /** Close each entry after so many bars; 0 disables. */
  hold: number
  pyramiding: number
}
export const DEFAULT_SETTINGS: BacktestSettings = { capital: 10000, sizeMode: 'percent', size: 100, commission: 0.1, slippage: 0.02, side: 'both', sl: 0, tp: 0, trail: 0, hold: 0, pyramiding: 1 }

export interface Trade {
  dir: 1 | -1
  qty: number
  i1: number; t1: number; p1: number
  i2: number; t2: number; p2: number
  pnl: number
  pnlPct: number
  /** Best and worst open profit during the trade, in percent. */
  mfe: number
  mae: number
  fees: number
  why: string
  open?: boolean
}

interface Pending { id: string; dir: 1 | -1; qty?: number; limit?: number; stop?: number; /** Adds to or takes from the position instead of turning it around. */ net?: boolean; /** the stop price of a stop-limit order has been reached */ armed?: boolean }
/** Part of a position to close. Nothing set means all of it. */
export interface Part { from?: string; qty?: number; pct?: number; lot?: Lot }
/** A stop, target or trailing stop. `loss`, `profit` and `gain` are distances from the entry price, used when no price is given. */
export interface Exit extends Part { id: string; stop?: number; loss?: number; limit?: number; profit?: number; trail?: number; /** The trail starts once price has reached this. */ start?: number; gain?: number }
export interface Lot { id: string; dir: 1 | -1; qty: number; q0: number; i: number; p: number; fee: number; /** exits that already took their part of it */ used: Set<string> }

/**
 * Broker emulator. Orders placed on bar i fill from bar i+1, at its open for market orders.
 * If a stop and a target both lie inside one bar, the stop is assumed to fill first.
 */
export class Broker {
  trades: Trade[] = []
  equity: Float64Array
  cash: number
  pos = 0
  avg = 0
  private lots: Lot[] = []
  private pend = new Map<string, Pending>()
  private closing: (Part & { why: string })[] = []
  private exits = new Map<string, Exit>()
  private next = new Map<string, Exit>()
  private best = 0
  private worst = 0
  private trailRef = NaN
  ruined = false
  private now = 0

  /** `start` is the first bar of the period that counts. What comes before only warms the rules up. */
  constructor(private bars: Bar[], public s: BacktestSettings, private start = 0) {
    this.cash = s.capital
    this.equity = new Float64Array(bars.length).fill(s.capital)
  }
  get entries() { return this.lots.length }

  order(id: string, dir: 1 | -1, o: { qty?: number; limit?: number; stop?: number; net?: boolean } = {}) {
    if (this.ruined || this.now < this.start) return
    if (this.s.side === 'long' && dir === -1) { this.close('Opposite signal'); return }
    if (this.s.side === 'short' && dir === 1) { this.close('Opposite signal'); return }
    this.pend.set(id, { id, dir, ...o })
  }
  cancel(id?: string) { if (id === undefined) { this.pend.clear(); this.next.clear(); return } this.pend.delete(id); for (const [k, x] of this.next) if (x.from === id || !this.pend.size) this.next.delete(k) }
  close(why = 'Exit signal', part: Part = {}) { if (this.pos) this.closing.push({ ...part, why }) }
  /** Attach a stop or target to the open entries it is meant for. It is also held for entries of that name that still wait. */
  exit(x: Exit) {
    const key = `${x.id}|${x.from ?? ''}`, mine = (id: string) => x.from === undefined || id === x.from
    if ([...this.pend.values()].some(o => mine(o.id))) this.next.set(key, x)
    if (this.lots.some(l => mine(l.id))) this.exits.set(key, x)
  }

  private px(p: number, dir: 1 | -1) { return p * (1 + (dir * this.s.slippage) / 100) }

  /** Close all or part of the position, oldest entry first. An exit with a key takes its part of each entry only once. */
  private reduce(i: number, price: number, why: string, part: Part = {}, key?: string) {
    const ls = this.lots.filter(l => (part.lot ? l === part.lot : part.from === undefined || l.id === part.from) && (key === undefined || !l.used.has(key)))
    // An attached exit counts its percentage from the size that was bought. A plain close counts from what is left.
    let left = part.qty ?? (part.pct === undefined ? Infinity : (ls.reduce((t, l) => t + (key === undefined ? l.qty : l.q0), 0) * part.pct) / 100)
    for (const l of ls) {
      if (key !== undefined) l.used.add(key)
      if (!(left > 0)) continue
      const q = Math.min(l.qty, left), paid = (l.fee * q) / l.qty, fee = (q * price * this.s.commission) / 100, gross = l.dir * (price - l.p) * q
      this.cash += gross - fee
      this.trades.push({ dir: l.dir, qty: q, i1: l.i, t1: this.bars[l.i].t, p1: l.p, i2: i, t2: this.bars[i].t, p2: price, pnl: gross - fee - paid, pnlPct: (100 * (gross - fee - paid)) / (l.p * q), mfe: this.best, mae: this.worst, fees: fee + paid, why })
      l.qty -= q; l.fee -= paid; left -= q
    }
    this.lots = this.lots.filter(l => l.qty > l.q0 * 1e-9)
    const size = this.lots.reduce((t, l) => t + l.qty, 0)
    this.pos = this.lots.length ? this.lots[0].dir * size : 0
    this.avg = size ? this.lots.reduce((t, l) => t + l.p * l.qty, 0) / size : 0
    if (!this.pos) { this.exits.clear(); this.trailRef = NaN }
  }

  private enter(i: number, o: Pending, raw: number) {
    const price = this.px(raw, o.dir), against = this.pos !== 0 && Math.sign(this.pos) !== o.dir
    if (against && !o.net) this.reduce(i, price, 'Reversed')
    if (!o.net && this.lots.length >= Math.max(1, this.s.pyramiding)) return false
    const eq = this.cash + this.pos * (raw - this.avg)
    if (eq <= 0) { this.ruined = true; return false }
    const f = this.s.commission / 100
    // Full-equity sizing leaves room for the entry fee.
    let qty = o.qty ?? (this.s.sizeMode === 'units' ? this.s.size : this.s.sizeMode === 'cash' ? this.s.size / price : (eq * this.s.size) / 100 / (price * (1 + f)))
    if (against && o.net) { const had = Math.abs(this.pos); this.reduce(i, price, 'Order', { qty }); qty -= had }
    if (!(qty > 0)) return false
    const fee = qty * price * f
    this.cash -= fee
    this.avg = (this.avg * Math.abs(this.pos) + price * qty) / (Math.abs(this.pos) + qty)
    this.pos += o.dir * qty
    if (!this.lots.length) { this.best = 0; this.worst = 0; this.trailRef = price; this.exits.clear() }
    for (const [k, x] of this.next) if (x.from === undefined || x.from === o.id) { this.exits.set(k, x); if (x.from !== undefined || !this.pend.size) this.next.delete(k) }
    this.lots.push({ id: o.id, dir: o.dir, qty, q0: qty, i, p: price, fee, used: new Set() })
    return true
  }

  /** Fill the stops and targets that bar i reached. */
  private work(i: number) {
    const b = this.bars[i], d = this.pos > 0 ? 1 : -1, avg = this.avg, s = this.s
    const list: [string | undefined, Exit, number][] = []
    for (const [k, x] of this.exits) {
      // Distances count from the price of each entry, not from their average.
      if (x.loss === undefined && x.profit === undefined && x.gain === undefined) list.push([k, x, avg])
      else for (const l of this.lots) if (x.from === undefined || l.id === x.from) list.push([k, { ...x, lot: l }, l.p])
    }
    if (s.sl || s.tp || s.trail) list.unshift([undefined, { id: '', loss: s.sl ? (avg * s.sl) / 100 : undefined, profit: s.tp ? (avg * s.tp) / 100 : undefined, trail: s.trail ? (avg * s.trail) / 100 : undefined }, avg])
    const stops: { at: number; why: string; key?: string; x: Exit }[] = [], goals: typeof stops = []
    for (const [key, x, base] of list) {
      const fixed = x.stop ?? (x.loss === undefined ? NaN : base - d * x.loss), begin = x.start ?? (x.gain === undefined ? undefined : base + d * x.gain)
      // The trail uses the best price before this bar, because the order of high and low inside it is unknown.
      const trail = x.trail !== undefined && (begin === undefined || d * (this.trailRef - begin) >= 0) ? this.trailRef - d * x.trail : NaN
      const byTrail = !(d * fixed >= d * trail) && !Number.isNaN(trail), stop = byTrail ? trail : fixed, goal = x.limit ?? (x.profit === undefined ? NaN : base + d * x.profit)
      // A trail without distance closes as soon as it starts.
      if (x.trail === 0 && begin !== undefined && (d === 1 ? b.h >= begin : b.l <= begin)) { goals.push({ at: begin, why: 'Trailing stop', key, x }); if (Number.isNaN(fixed)) continue }
      if (d === 1 ? b.l <= stop : b.h >= stop) stops.push({ at: stop, why: byTrail ? 'Trailing stop' : 'Stop loss', key, x })
      if (d === 1 ? b.h >= goal : b.l <= goal) goals.push({ at: goal, why: 'Take profit', key, x })
    }
    for (const h of stops.sort((p, q) => d * (q.at - p.at))) {
      if (!this.pos) return
      const p = this.px(d === 1 ? Math.min(b.o, h.at) : Math.max(b.o, h.at), (-d) as 1 | -1)
      this.worst = Math.min(this.worst, (100 * d * (p - avg)) / avg)
      this.reduce(i, p, h.why, h.x, h.key)
    }
    for (const h of goals.sort((p, q) => d * (p.at - q.at))) {
      if (!this.pos) return
      const p = d === 1 ? Math.max(b.o, h.at) : Math.min(b.o, h.at)
      this.best = Math.max(this.best, (100 * d * (p - avg)) / avg)
      this.reduce(i, p, h.why, h.x, h.key)
    }
  }

  /** Work the orders on bar i, then mark equity to its close. */
  step(i: number) {
    const b = this.bars[i]
    this.now = i
    let midBar = false
    for (const c of this.closing) if (this.pos) this.reduce(i, this.px(b.o, this.pos > 0 ? -1 : 1), c.why, c)
    this.closing.length = 0
    for (const o of [...this.pend.values()]) {
      if (o.limit === undefined && o.stop === undefined) { this.pend.delete(o.id); this.enter(i, o, b.o); continue }
      let at: number | null = null
      if (o.stop !== undefined && o.limit !== undefined) {
        // Both prices: the limit order only starts to work once the stop price has been reached.
        const was = o.armed, go = was ? b.o : o.dir === 1 ? Math.max(b.o, o.stop) : Math.min(b.o, o.stop)
        if (!was && (o.dir === 1 ? b.h < o.stop : b.l > o.stop)) continue
        o.armed = true
        if (o.dir === 1 ? go <= o.limit : go >= o.limit) at = go
        else if (o.dir === 1 ? b.l <= o.limit : b.h >= o.limit) at = o.limit
      } else if (o.stop !== undefined && (o.dir === 1 ? b.h >= o.stop : b.l <= o.stop)) at = o.dir === 1 ? Math.max(b.o, o.stop) : Math.min(b.o, o.stop)
      else if (o.limit !== undefined && (o.dir === 1 ? b.l <= o.limit : b.h >= o.limit)) at = o.dir === 1 ? Math.min(b.o, o.limit) : Math.max(b.o, o.limit)
      if (at !== null) { this.pend.delete(o.id); if (this.enter(i, o, at)) midBar = true }
    }
    if (this.pos && !midBar && (this.exits.size || this.s.sl || this.s.tp || this.s.trail)) this.work(i)
    if (this.pos) {
      const d = this.pos > 0 ? 1 : -1
      this.best = Math.max(this.best, (100 * d * ((d === 1 ? b.h : b.l) - this.avg)) / this.avg)
      this.worst = Math.min(this.worst, (100 * d * ((d === 1 ? b.l : b.h) - this.avg)) / this.avg)
      this.trailRef = d === 1 ? Math.max(this.trailRef, b.h) : Math.min(this.trailRef, b.l)
    }
    // An entry leaves at the open that comes `hold` bars after its own bar.
    if (this.s.hold > 0) for (const l of this.lots) if (i - l.i >= this.s.hold - 1) this.close(this.s.hold === 1 ? 'After 1 bar' : `After ${this.s.hold} bars`, { lot: l })
    this.equity[i] = this.cash + this.pos * (b.c - this.avg)
  }

  finish(ms: number): BacktestResult {
    const n = this.bars.length
    const closed = this.trades.length
    if (this.pos && n) {
      // Report the open position at the last price without altering realised equity.
      const cash = this.cash, lots = this.lots.map(l => ({ ...l })), pos = this.pos, avg = this.avg
      this.reduce(n - 1, this.bars[n - 1].c, 'Still open')
      for (let k = closed; k < this.trades.length; k++) this.trades[k].open = true
      this.cash = cash; this.lots = lots; this.pos = pos; this.avg = avg
    }
    const k = this.start, trades = k ? this.trades.map(t => ({ ...t, i1: t.i1 - k, i2: t.i2 - k })) : this.trades, equity = k ? this.equity.slice(k) : this.equity
    return { trades, equity, stats: stats(trades, equity, k ? this.bars.slice(k) : this.bars, this.s, ms), ruined: this.ruined }
  }
}

export interface Stats {
  net: number; netPct: number; buyHoldPct: number; maxDd: number; maxDdPct: number; trades: number; wins: number; winRate: number
  profitFactor: number; avgTrade: number; avgWin: number; avgLoss: number; expectancyPct: number; sharpe: number; sortino: number; cagr: number; calmar: number
  exposure: number; maxLossRun: number; fees: number; longNet: number; shortNet: number; longN: number; shortN: number; avgBars: number; bestPct: number; worstPct: number
}
export interface BacktestResult { trades: Trade[]; equity: Float64Array; stats: Stats; ruined: boolean }

export function stats(trades: Trade[], eq: Float64Array, bars: Bar[], s: BacktestSettings, ms: number): Stats {
  const n = eq.length
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const w = trades.filter(t => t.pnl > 0), l = trades.filter(t => t.pnl <= 0)
  const gw = sum(w.map(t => t.pnl)), gl = -sum(l.map(t => t.pnl))
  let peak = s.capital, dd = 0, ddp = 0
  for (let i = 0; i < n; i++) { peak = Math.max(peak, eq[i]); dd = Math.max(dd, peak - eq[i]); ddp = Math.max(ddp, (peak - eq[i]) / peak) }
  const rets: number[] = []
  for (let i = 1; i < n; i++) rets.push(eq[i - 1] > 0 ? eq[i] / eq[i - 1] - 1 : 0)
  const mean = rets.length ? sum(rets) / rets.length : 0
  const sd = Math.sqrt(sum(rets.map(r => (r - mean) ** 2)) / Math.max(1, rets.length - 1))
  const dsd = Math.sqrt(sum(rets.map(r => Math.min(0, r) ** 2)) / Math.max(1, rets.length))
  // Annualise from the real span covered, because stocks trade for only part of each day.
  const years = n > 1 ? (bars[n - 1].t - bars[0].t + ms) / (365.25 * 864e5) : 0
  const per = years > 0 ? Math.sqrt(n / years) : 0
  const end = n ? eq[n - 1] : s.capital
  const cagr = years > 0.02 && end > 0 ? ((end / s.capital) ** (1 / years) - 1) * 100 : NaN
  let run = 0, maxRun = 0
  for (const t of trades) { run = t.pnl <= 0 ? run + 1 : 0; maxRun = Math.max(maxRun, run) }
  const inMkt = new Uint8Array(n)
  for (const t of trades) for (let i = t.i1; i <= t.i2; i++) inMkt[i] = 1
  const L = trades.filter(t => t.dir === 1), S = trades.filter(t => t.dir === -1)
  return {
    net: end - s.capital, netPct: 100 * (end / s.capital - 1), buyHoldPct: n ? 100 * (bars[n - 1].c / bars[0].o - 1) : 0, maxDd: dd, maxDdPct: 100 * ddp,
    trades: trades.length, wins: w.length, winRate: trades.length ? (100 * w.length) / trades.length : 0, profitFactor: gl ? gw / gl : gw ? Infinity : 0,
    avgTrade: trades.length ? sum(trades.map(t => t.pnl)) / trades.length : 0, avgWin: w.length ? gw / w.length : 0, avgLoss: l.length ? gl / l.length : 0,
    expectancyPct: trades.length ? sum(trades.map(t => t.pnlPct)) / trades.length : 0, sharpe: sd ? (mean / sd) * per : 0, sortino: dsd ? (mean / dsd) * per : 0,
    cagr, calmar: ddp ? cagr / (100 * ddp) : 0, exposure: n ? (100 * inMkt.reduce((a, b) => a + b, 0)) / n : 0, maxLossRun: maxRun, fees: sum(trades.map(t => t.fees)),
    longNet: sum(L.map(t => t.pnl)), shortNet: sum(S.map(t => t.pnl)), longN: L.length, shortN: S.length,
    avgBars: trades.length ? sum(trades.map(t => t.i2 - t.i1)) / trades.length : 0,
    bestPct: trades.length ? Math.max(...trades.map(t => t.pnlPct)) : 0, worstPct: trades.length ? Math.min(...trades.map(t => t.pnlPct)) : 0,
  }
}

/* ------------------------------------------------------------ strategies */

export interface Signals { long?: Uint8Array; short?: Uint8Array; exitLong?: Uint8Array; exitShort?: Uint8Array; stop?: (i: number, dir: 1 | -1) => number }
export interface StrategyDef { id: string; name: string; desc: string; params: ParamDef[]; gen(x: CalcCtx, p: Params): Signals }

const int = (k: string, label: string, def: number, min = 1, max = 500): ParamDef => ({ k, label, type: 'int', def, min, max, step: 1 })
const flt = (k: string, label: string, def: number, min = 0, max = 50, step = 0.1): ParamDef => ({ k, label, type: 'float', def, min, max, step })
const N = (p: Params, k: string) => Number(p[k])
const u8 = (n: number, f: (i: number) => boolean) => { const r = new Uint8Array(n); for (let i = 1; i < n; i++) r[i] = +f(i); return r }

export const STRATEGIES: StrategyDef[] = [
  { id: 'macross', name: 'Moving average cross', desc: 'Long when the fast EMA crosses above the slow one, short on the opposite cross.', params: [int('fast', 'Fast', 20), int('slow', 'Slow', 50)],
    gen(x, p) { const r = ta.crosses(ta.ema(x.c, N(p, 'fast')), ta.ema(x.c, N(p, 'slow'))); return { long: r.up, short: r.down } } },
  { id: 'supertrend', name: 'Supertrend', desc: 'Always in the market, in the direction of Supertrend.', params: [int('len', 'ATR length', 10), flt('mult', 'Multiplier', 3, 0.5, 20)],
    gen(x, p) { const { dir } = ta.supertrend(x.h, x.l, x.c, N(p, 'len'), N(p, 'mult')); return { long: u8(x.n, i => dir[i] === 1 && dir[i - 1] === -1), short: u8(x.n, i => dir[i] === -1 && dir[i - 1] === 1) } } },
  { id: 'rsi', name: 'RSI reversal', desc: 'Buys when RSI leaves oversold, sells when it leaves overbought.', params: [int('len', 'Length', 14), int('lo', 'Oversold', 30, 1, 50), int('hi', 'Overbought', 70, 50, 99)],
    gen(x, p) { const r = ta.rsi(x.c, N(p, 'len')); return { long: ta.crosses(r, N(p, 'lo')).up, short: ta.crosses(r, N(p, 'hi')).down } } },
  { id: 'macd', name: 'MACD with trend filter', desc: 'MACD signal crosses, taken only on the right side of a long average.', params: [int('fast', 'Fast', 12), int('slow', 'Slow', 26), int('sig', 'Signal', 9), int('trend', 'Trend EMA', 200)],
    gen(x, p) { const m = ta.macd(x.c, N(p, 'fast'), N(p, 'slow'), N(p, 'sig')), t = ta.ema(x.c, N(p, 'trend')), r = ta.crosses(m.line, m.signal); return { long: u8(x.n, i => !!r.up[i] && x.c[i] > t[i]), short: u8(x.n, i => !!r.down[i] && x.c[i] < t[i]), exitLong: r.down, exitShort: r.up } } },
  { id: 'bbrev', name: 'Bollinger mean reversion', desc: 'Fades closes back inside the bands and exits at the middle.', params: [int('len', 'Length', 20), flt('mult', 'Deviations', 2, 0.5, 5)],
    gen(x, p) { const m = ta.sma(x.c, N(p, 'len')), s = ta.stdev(x.c, N(p, 'len')), k = N(p, 'mult'); const u = ta.zip(m, s, (a, b) => a + k * b), d = ta.zip(m, s, (a, b) => a - k * b); return { long: ta.crosses(x.c, d).up, short: ta.crosses(x.c, u).down, exitLong: ta.crosses(x.c, m).up, exitShort: ta.crosses(x.c, m).down } } },
  { id: 'donchian', name: 'Donchian breakout (turtle)', desc: 'Enters on an N-bar breakout and leaves on a shorter opposite channel.', params: [int('inn', 'Entry channel', 20), int('out', 'Exit channel', 10)],
    gen(x, p) { const h = ta.shift(ta.highest(x.h, N(p, 'inn')), 1), l = ta.shift(ta.lowest(x.l, N(p, 'inn')), 1), eh = ta.shift(ta.highest(x.h, N(p, 'out')), 1), el = ta.shift(ta.lowest(x.l, N(p, 'out')), 1); return { long: u8(x.n, i => x.c[i] > h[i]), short: u8(x.n, i => x.c[i] < l[i]), exitLong: u8(x.n, i => x.c[i] < el[i]), exitShort: u8(x.n, i => x.c[i] > eh[i]) } } },
  { id: 'squeeze', name: 'Squeeze breakout', desc: 'Waits for volatility compression, then follows the first expansion.', params: [int('len', 'Length', 20), flt('kc', 'KC multiplier', 1.5, 0.5, 4)],
    gen(x, p) { const l = N(p, 'len'), m = ta.sma(x.c, l), s = ta.stdev(x.c, l), r = ta.sma(ta.trueRange(x.h, x.l, x.c), l), on = (i: number) => 2 * s[i] < N(p, 'kc') * r[i]; return { long: u8(x.n, i => on(i - 1) && !on(i) && x.c[i] > m[i]), short: u8(x.n, i => on(i - 1) && !on(i) && x.c[i] < m[i]), exitLong: ta.crosses(x.c, m).down, exitShort: ta.crosses(x.c, m).up } } },
  { id: 'structure', name: 'Market structure', desc: 'Trades a change of character and stays until structure flips back.', params: [int('len', 'Swing length', 5, 2, 50)],
    gen(x, p) { const m = marketStructure(x.bars, N(p, 'len')); const long = new Uint8Array(x.n), short = new Uint8Array(x.n); for (const b of m.breaks) if (b.type === 'CHoCH') (b.dir === 1 ? long : short)[b.i] = 1; return { long, short } } },
  { id: 'confluence', name: 'Confluence score', desc: 'Enters when enough of seven trend, momentum and volume rules agree.', params: [int('need', 'Votes to enter', 5, 1, 7), int('out', 'Exit below', 1, -7, 6)],
    gen(x, p) { const s = confluence(x), q = N(p, 'need'), o = N(p, 'out'); return { long: u8(x.n, i => s[i] >= q && s[i - 1] < q), short: u8(x.n, i => s[i] <= -q && s[i - 1] > -q), exitLong: u8(x.n, i => s[i] < o), exitShort: u8(x.n, i => s[i] > -o) } } },
]

export interface RuleSet { long: Cond[]; exitLong: Cond[]; short: Cond[]; exitShort: Cond[] }

/** `from` is the bar from which on it trades. */
export function runSignals(bars: Bar[], g: Signals, s: BacktestSettings, ms: number, from = 0): BacktestResult {
  const b = new Broker(bars, s, from)
  for (let i = from; i < bars.length; i++) {
    b.step(i)
    if (g.exitLong?.[i] && b.pos > 0) b.close()
    if (g.exitShort?.[i] && b.pos < 0) b.close()
    if (g.long?.[i]) b.order('L', 1)
    else if (g.short?.[i]) b.order('S', -1)
  }
  return b.finish(ms)
}
export function runStrategy(bars: Bar[], def: StrategyDef, p: Params, s: BacktestSettings, ms: number, from = 0): BacktestResult {
  return runSignals(bars, def.gen(makeCtx(bars, { ms }), p), s, ms, from)
}
export function runRules(bars: Bar[], r: RuleSet, s: BacktestSettings, ms: number, from = 0, days?: Days): BacktestResult {
  const e = new CondEval(bars, ms, days)
  return runSignals(bars, { long: e.all(r.long), short: e.all(r.short), exitLong: e.all(r.exitLong), exitShort: e.all(r.exitShort) }, s, ms, from)
}

/* ------------------------------------------------------------ optimiser and robustness */

export interface OptRow { p: Params; train: Stats; test: Stats }
/** Grid search with the last `holdout` share of bars kept aside, so overfitting is visible. */
export async function optimize(bars: Bar[], def: StrategyDef, base: Params, axes: { k: string; values: number[] }[], s: BacktestSettings, ms: number, holdout = 0.3, onProgress?: (done: number, total: number) => boolean | void, from = 0): Promise<OptRow[]> {
  const ctx = makeCtx(bars, { ms })
  const cut = from + Math.floor((bars.length - from) * (1 - holdout))
  let combos: Params[] = [{ ...base }]
  for (const a of axes) combos = combos.flatMap(c => a.values.map(v => ({ ...c, [a.k]: v })))
  const rows: OptRow[] = []
  const trainBars = bars.slice(from, cut), testBars = bars.slice(cut)
  let last = Date.now()
  for (let k = 0; k < combos.length; k++) {
    // Signals use full history for warm-up; each period is then traded separately from flat.
    const g = def.gen(ctx, combos[k])
    const part = (bs: Bar[], a: number, z: number) => { const c = (u?: Uint8Array) => u?.slice(a, z); return runSignals(bs, { long: c(g.long), short: c(g.short), exitLong: c(g.exitLong), exitShort: c(g.exitShort) }, s, ms).stats }
    rows.push({ p: combos[k], train: part(trainBars, from, cut), test: part(testBars, cut, bars.length) })
    if (Date.now() - last > 30) {
      if (onProgress?.(k + 1, combos.length) === false) break
      await new Promise(r => setTimeout(r))
      last = Date.now()
    }
  }
  return rows
}

export interface MonteCarlo { runs: number; p5: number; p50: number; p95: number; ddP50: number; ddP95: number; lossChance: number }
/** Resample the trade list with replacement to see how much of the result was ordering and luck. */
export function monteCarlo(trades: Trade[], s: BacktestSettings, runs = 1000): MonteCarlo | null {
  const r = trades.filter(t => !t.open).map(t => t.pnl / s.capital)
  if (r.length < 10) return null
  let seed = 12345
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const ends: number[] = [], dds: number[] = []
  for (let k = 0; k < runs; k++) {
    let e = 1, peak = 1, dd = 0
    for (let j = 0; j < r.length; j++) { e += r[Math.floor(rnd() * r.length)]; peak = Math.max(peak, e); dd = Math.max(dd, (peak - e) / peak) }
    ends.push(100 * (e - 1)); dds.push(100 * Math.min(1, dd))
  }
  ends.sort((a, b) => a - b); dds.sort((a, b) => a - b)
  const q = (a: number[], f: number) => a[Math.min(a.length - 1, Math.floor(f * a.length))]
  return { runs, p5: q(ends, 0.05), p50: q(ends, 0.5), p95: q(ends, 0.95), ddP50: q(dds, 0.5), ddP95: q(dds, 0.95), lossChance: (100 * ends.filter(x => x < 0).length) / runs }
}
