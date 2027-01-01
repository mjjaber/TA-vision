/** Everything live behind one chart: its data, derived bars, indicator results and overlays. */
import { decimals, type Chart, type IndView } from '../chart/Chart'
import { eventsOf, fetchBars, getSeries, over, providerOf, release, type Series } from '../data/feed'
import { falling, parted, share, splitWords } from '../engine/dividends'
import { C, defaults, indicatorById, makeCtx, projectHTF } from '../engine/indicators'
import { baseInterval, bucketEnd, iv, type Interval } from '../engine/intervals'
import { footprint, niceStep } from '../engine/profile'
import { daysOf, isFrom, type Days } from '../engine/since'
import * as tf from '../engine/transforms'
import type { Arr, Bar, CalcCtx, Events, IndicatorDef, IndicatorOutput, Marker } from '../engine/types'
import type { Trade } from '../engine/backtest'
import { errorOf } from './scripts'
import type { Cell, IndInst, State } from './store'

export interface IndResult { inst: IndInst; def: IndicatorDef | null; out: IndicatorOutput | null; error?: string; pane: string }
type Src = Pick<State, 'replay' | 'settings'>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** The start of the last `n` trading days. */
export function lastDays(b: Bar[], n: number): number { let k = b.length - 1; for (; k > 0; k--) if (b[k].t - b[k - 1].t > 7 * 36e5 && --n <= 0) break; return b[Math.max(0, k)]?.t ?? 0 }
/** The bars that show a stretch of time. Before the first trade of a year, or of a company, they are the nearest ones, and `near` tells which. */
export function stretchOf(b: Bar[], from: number, to: number, ms: number): { from: number; to: number; near?: 'first' | 'last' } {
  const a = b.findIndex(x => x.t >= from); let z = b.length - 1
  while (z >= 0 && b[z].t > to) z--
  if (a >= 0 && a <= z) return { from: b[a].t, to: b[z].t }
  if (z < 0) return { from: b[0].t, to: b[Math.min(b.length - 1, 60)].t, near: 'first' }
  return { from: ms < 864e5 ? lastDays(b.slice(0, z + 1), 1) : b[Math.max(0, z - 20)].t, to: b[z].t, near: 'last' }
}
/** Bars whose close is at or before `now`. Replay never shows a bar before it has finished. */
export function cut(bars: Bar[], i: Interval, now: number): Bar[] {
  let lo = 0, hi = bars.length
  while (lo < hi) { const m = (lo + hi) >> 1; if (bucketEnd(bars[m].t, i) <= now) lo = m + 1; else hi = m }
  return lo === bars.length ? bars : bars.slice(0, lo)
}
/** Last known value of another series at each bar. */
function align(bars: Bar[], other: Bar[]): Arr {
  const r = new Float64Array(bars.length).fill(NaN)
  let j = -1
  for (let i = 0; i < bars.length; i++) { while (j + 1 < other.length && other[j + 1].t <= bars[i].t) j++; if (j >= 0) r[i] = other[j].c }
  return r
}
const TIMELESS = new Set(['renko', 'range', 'linebreak', 'kagi', 'pnf'])

const dayOf = (t = 0) => Math.floor(t / 864e5)

export class CellRuntime {
  series: Series | null = null
  /** Bars at the chart's interval, before any chart-type transform. */
  raw: Bar[] = []
  bars: Bar[] = []
  results = new Map<string, IndResult>()
  chart: Chart | null = null
  cell: Cell
  iv: Interval
  trades: Trade[] | null = null
  /** Dividends and splits of every symbol on this chart, once they are known. */
  private paid = new Map<string, Events>()
  private asked = new Set<string>()
  /** those that could not be loaded */
  private missing = new Set<string>()
  /** day of the newest bar when they were last asked for */
  private learnt = 0
  private marks: { t: number; dir: 1 | -1 }[] = []
  private env: Src
  private subs = new Set<() => void>()
  private off: (() => void) | null = null
  private extra = new Map<string, { s: Series; off: () => void; busy: boolean }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private cost = 0
  private heavyKey = ''
  private view: [number, number] = [0, 0]
  private boxKey = ''
  private box = 0
  private symKey = ''
  private sub: Series | null = null
  private subOff: (() => void) | null = null
  private raf = 0
  private dead = false
  /** Bumped whenever results change, for React. */
  rev = 0

  constructor(cell: Cell, env: Src) { this.cell = cell; this.env = env; this.iv = iv(cell.interval); this.open() }
  on(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f) } }
  private emit() { this.rev++; if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.subs.forEach(f => f()) }) }

  attach(c: Chart) { this.chart = c; if (this.bars.length) c.setBars(this.bars, this.iv, true, this.dp); this.apply(true); this.push() }

  /* ------------------------------------------------------------ dividends */

  private get shown() { return [this.cell.symbol, ...this.cell.compares.map(c => c.symbol)] }
  /** Does a stock on this chart pay, as far as is known? */
  get pays() { return this.shown.some(s => this.paid.get(s)?.div.length) }
  /** Are older prices lowered by what was paid since? Footprints are built from single trades, which stay as they were. */
  get adj() { return !!this.cell.adj && this.pays && this.cell.type !== 'footprint' }
  /** Lines without their dividends although prices are adjusted: an index counts none, and some could not be loaded yet. */
  get bare(): { symbol: string; failed: boolean }[] { return this.adj || (this.cell.adj && this.missing.size) ? this.shown.flatMap(symbol => (this.missing.has(symbol) ? [{ symbol, failed: true }] : symbol.includes(':^') ? [{ symbol, failed: false }] : []) as { symbol: string; failed: boolean }[]) : [] }
  /** Ask for the dividends of a stock. An answer is kept by the source, so asking again costs next to nothing. */
  private learn(symbol: string, misses = 0) {
    if (this.asked.has(symbol)) return
    this.asked.add(symbol)
    void eventsOf(symbol).then(e => {
      this.asked.delete(symbol)
      if (this.missing.delete(symbol)) this.emit()
      const was = this.paid.get(symbol)
      if (this.dead || e === was || (!was && !e.div.length && !e.split.length) || JSON.stringify(e) === JSON.stringify(was)) return
      this.paid.set(symbol, e)
      if (this.cell.adj) this.history(); else this.push()
      this.emit()
    }, () => { if (!this.paid.has(symbol)) this.missing.add(symbol); this.emit(); setTimeout(() => { this.asked.delete(symbol); if (!this.dead && this.shown.includes(symbol)) this.learn(symbol, misses + 1) }, Math.min(6e5, 1e4 * 2 ** misses)) })
  }
  /** New prices can come with a new dividend or split. */
  private relearn() { this.learnt = dayOf(this.series?.newest); for (const s of new Set(this.shown)) this.learn(s) }
  /** What was paid and split. Replay knows nothing of what comes after its own time. */
  private known(symbol: string): Events | undefined {
    const e = this.paid.get(symbol), { on, now } = this.env.replay
    if (!e || !on) return e
    let x = this.then.get(symbol)
    if (x?.e !== e || x.now !== now) this.then.set(symbol, (x = { e, now, was: { div: e.div.filter(d => d[0] < now), split: e.split.filter(d => d[0] < now) } }))
    return x.was
  }
  private then = new Map<string, { e: Events; now: number; was: Events }>()
  /** The bars of a series as this chart shows them. */
  private line(s: Series | null | undefined, symbol: string, i: Interval, plain = false): Bar[] {
    const e = !plain && this.cell.adj && this.cell.type !== 'footprint' ? this.known(symbol) : undefined, b = !s ? [] : e ? s.less(e.div) : s.bars
    return this.env.replay.on ? cut(b, i, this.env.replay.now) : b
  }
  /** Lowered prices have endless decimals, so the real ones tell how many to show. */
  private get dp() { return decimals(this.series?.bars.length ? this.series.bars : this.raw) }
  private events(): { i: number; k: 'D' | 'S'; text: string }[] {
    const e = this.known(this.cell.symbol), b = this.raw
    if (!e || !this.env.settings.events || this.bars.length !== b.length || TIMELESS.has(this.cell.type)) return []
    const plain = this.source()
    return [...falling(b, e.div, this.iv).map(([i, a]) => ({ i, k: 'D' as const, text: `Dividend ${share(a)}${i && plain[i - 1]?.c > 0 ? `, ${((a / plain[i - 1].c) * 100).toFixed(2)}%` : ''}` })), ...e.split.flatMap(x => falling(b, [x], this.iv).map(([i]) => { const w = splitWords(this.cell.symbol, x), [s, g] = parted(this.cell.symbol, x); return { i, k: 'S' as const, text: g > 1 ? w[0].toUpperCase() + w.slice(1) : s > 1 && s < 1.34 && w.includes('%') ? `Dividend in shares, ${w}` : `Split ${w}` } }))].sort((x, y) => x.i - y.i)
  }

  private open() {
    const key = `${this.cell.symbol}|${this.cell.interval}`
    if (key === this.symKey) return
    this.symKey = key
    this.iv = iv(this.cell.interval)
    this.off?.()
    if (this.series) release(this.series)
    const s = (this.series = getSeries(this.cell.symbol, this.cell.interval))
    this.off = s.on(k => {
      if (k === 'tick') { if (!this.env.replay.on) this.tick(); if (dayOf(s.newest) !== this.learnt) this.relearn() }
      else if (k === 'history') { this.history(false, true); this.relearn() }
      else { if (this.chart) this.chart.live = s.live && !this.env.replay.on; this.emit() }
    })
    this.raw = []; this.bars = []; this.results.clear(); this.boxKey = ''; this.trades = null
    this.learn(this.cell.symbol)
    this.chart?.setBars([], this.iv, true)
    if (s.status === 'ready') this.history(true)
    this.emit()
  }
  /** New settings for this chart. */
  update(cell: Cell, env: Src) {
    const p = this.cell, e = this.env
    this.cell = cell; this.env = env
    if (`${cell.symbol}|${cell.interval}` !== this.symKey) { this.wire(); this.open(); if (cell.weights !== p.weights || cell.mode !== p.mode || cell.invert !== p.invert || cell.type !== p.type || env.settings !== e.settings) this.apply(cell.type !== p.type); return }
    const rep = env.replay.on !== e.replay.on || (env.replay.on && env.replay.now !== e.replay.now)
    const shape = cell.type !== p.type || cell.box !== p.box
    if (rep || shape || !cell.adj !== !p.adj) this.history(shape && (TIMELESS.has(cell.type) || TIMELESS.has(p.type)) || env.replay.on !== e.replay.on, !cell.adj !== !p.adj)
    else if (cell.inds !== p.inds || cell.compares !== p.compares || env.settings !== e.settings) { this.wire(); this.compute(true) }
    if (cell.weights !== p.weights || cell.mode !== p.mode || cell.invert !== p.invert || shape || env.settings !== e.settings) this.apply()
  }
  private apply(first = false) {
    const c = this.chart
    if (!c) return
    const wasFp = c.type === 'footprint'
    c.type = this.cell.type; c.mode = this.cell.mode; c.invert = this.cell.invert
    if (this.cell.type === 'footprint' && (!wasFp || first)) { c.bw = 96; c.right = this.bars.length + 0.5 }
    else if (wasFp && this.cell.type !== 'footprint') c.reset()
    c.draw(2)
  }

  /* ------------------------------------------------------------ bars */

  private derive(src: Bar[]): Bar[] {
    const t = this.cell.type
    if (t === 'heikin') return tf.heikinAshi(src)
    if (!TIMELESS.has(t) || !src.length) return src
    // The brick size is fixed when history loads; recalculating it on each tick would redraw the past.
    const key = `${t}|${this.series?.epoch}|${this.cell.box}|${this.adj}`
    if (key !== this.boxKey) { this.boxKey = key; this.box = tf.autoBox(src, this.cell.box * (t === 'kagi' ? 2 : 1)) }
    const b = this.box
    return t === 'renko' ? tf.renko(src, b) : t === 'range' ? tf.rangeBars(src, b) : t === 'linebreak' ? tf.lineBreak(src, 3) : t === 'kagi' ? tf.kagi(src, b) : tf.pointFigure(src, b)
  }
  get boxSize() { return TIMELESS.has(this.cell.type) && this.cell.type !== 'linebreak' ? this.box : 0 }
  /** The prices as they were paid. */
  private source(): Bar[] { return this.line(this.series, this.cell.symbol, this.iv, true) }
  private history(reset = false, keep = false) {
    if (this.series?.status !== 'ready') { this.emit(); return }
    // Other prices make another number of bricks, so the same place has to be found by its time.
    const c = this.chart, at = keep && c && TIMELESS.has(this.cell.type) && c.right < this.bars.length - 1 ? c.timeAt(c.right) : null
    this.raw = this.line(this.series, this.cell.symbol, this.iv)
    this.bars = this.derive(this.raw)
    this.wire()
    c?.setBars(this.bars, this.iv, reset, this.dp)
    if (c && at !== null) c.right = c.indexAt(at)
    this.compute(true)
    for (const x of this.extra.values()) this.reach(x)
    this.emit()
  }
  private tick() {
    this.raw = this.line(this.series, this.cell.symbol, this.iv)
    const heavy = TIMELESS.has(this.cell.type)
    if (!heavy) { this.bars = this.derive(this.raw); this.chart?.setBars(this.bars, this.iv, false, this.dp) }
    this.emit()
    if (this.timer) return
    // Recalculate at a pace the device can keep up with.
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.dead) return
      if (heavy) { this.bars = this.derive(this.raw); this.chart?.setBars(this.bars, this.iv, false, this.dp) }
      this.compute(false)
    }, Math.min(5000, Math.max(200, this.cost * 8)))
  }

  /* ------------------------------------------------------------ extra series */

  private wire() {
    const want = new Set<string>()
    for (const c of this.cell.compares) { want.add(`${c.symbol}|${this.cell.interval}`); this.learn(c.symbol) }
    for (const i of this.cell.inds) if (i.tf && iv(i.tf).ms > this.iv.ms) want.add(`${this.cell.symbol}|${i.tf}`)
    if (this.dates.length && iv(this.cell.interval).key !== '1D') want.add(`${this.cell.symbol}|1D`)
    for (const [k, v] of this.extra) if (!want.has(k)) { v.off(); release(v.s); this.extra.delete(k) }
    for (const k of want) if (!this.extra.has(k)) { const cutAt = k.lastIndexOf('|'), s = getSeries(k.slice(0, cutAt), k.slice(cutAt + 1)); this.extra.set(k, { s, off: s.on(q => { if (q !== 'tick') { this.compute(true); this.emit(); const x = this.extra.get(k); if (x) this.reach(x) } }), busy: false }) }
  }
  private tested: string[] = []
  /** The days from which the indicators, and the rules that are being tested, count a change. */
  private get dates() { return [...this.tested, ...this.cell.inds.filter(i => i.id === 'since').map(i => String(i.params.from ?? 'year'))].filter(isFrom) }
  ask(f: string[]) { if (f.join() !== this.tested.join()) { this.tested = f; this.wire(); this.deep(); this.emit() } }
  private get daily() { return this.iv.key === '1D' ? this.series : this.extra.get(`${this.cell.symbol}|1D`)?.s }
  private closes: { k: string; v: Days } | null = null
  /** The closes of each day, which such a change is counted from on bars of every size. */
  get days(): Days | undefined {
    const s = this.dates.length ? this.daily : null, b = s?.status !== 'ready' ? [] : s === this.series ? this.raw : this.line(s, this.cell.symbol, s.interval), z = b.at(-1)
    if (!z) return undefined
    const k = `${this.cell.symbol}|${b.length}|${b[0].t}|${b[0].c}|${z.t}|${z.c}`
    return (this.closes?.k === k ? this.closes : (this.closes = { k, v: daysOf(b) })).v
  }
  private seeking = new Set<Series>()
  /** They have to go back to before the day. */
  private deep() {
    const s = this.daily, a = s?.bars[0]?.t, b = this.raw
    if (!s || this.seeking.has(s) || s.status !== 'ready' || s.done || a === undefined || !b.length) return
    const t = Math.min(...this.dates.map(f => (f === 'year' ? Date.UTC(new Date(b[s === this.series ? b.length - 1 : 0].t).getUTCFullYear(), 0, 1) : Date.parse(f.split('/')[0])) - 10 * 864e5))
    if (!(t < a)) return
    this.seeking.add(s)
    void s.until(t, 20000).finally(() => { this.seeking.delete(s); if (!this.dead && s.bars[0]?.t < a) this.deep() })
  }
  /** Compared symbols and longer bars go back as far as the chart does. */
  private reach(x: { s: Series; busy: boolean }) {
    const t = this.raw[0]?.t
    if (t === undefined || x.busy || x.s.status !== 'ready' || x.s.done || !x.s.bars.length || x.s.bars[0].t <= t) return
    x.busy = true
    const was = x.s.bars[0].t
    // The chart may have gone back further in the meantime.
    void x.s.until(t).finally(() => { x.busy = false; if (!this.dead && x.s.bars[0]?.t < was) this.reach(x) })
  }

  /* ------------------------------------------------------------ indicators */

  /** Is the trading day of the newest bar over? */
  get done() { const b = this.raw[this.raw.length - 1]; return !!b && !this.env.replay.on && over(this.cell.symbol, b.t, b.t + this.iv.ms) }

  /** `all` also reruns the heavy analyses, which otherwise wait for a bar to close. */
  compute(all: boolean) {
    const bars = this.bars
    if (!bars.length) { this.push(); return }
    if (all) this.deep()
    const t0 = performance.now(), done = this.done, hk = `${bars.length}|${bars[bars.length - 1].t}|${done}`
    const heavy = all || hk !== this.heavyKey
    this.heavyKey = hk
    const s = this.env.settings, extra = new Map<string, Arr>(), days = this.days
    const ctx = makeCtx(bars, { ms: this.iv.ms, done, up: s.up, down: s.down, view: this.view, extra, days })
    // Averaged candles sit on the same bars as the real ones. Bricks do not.
    let real: CalcCtx | null = null
    const shaped = bars !== this.raw, aligned = bars.length === this.raw.length && this.cell.type === 'heikin'
    const next = new Map<string, IndResult>()
    // Indicators can read other indicators, so run them in dependency order.
    const todo = [...this.cell.inds], ids = new Set(todo.map(i => i.uid))
    const deps = (i: IndInst) => Object.values(i.params).filter((v): v is string => typeof v === 'string' && v.startsWith('ind:')).map(v => v.split(':')[1]).filter(u => ids.has(u) && u !== i.uid)
    while (todo.length) {
      let k = todo.findIndex(i => deps(i).every(d => next.has(d)))
      if (k < 0) k = 0
      const i = todo.splice(k, 1)[0], def = indicatorById.get(i.id) ?? null, old = this.results.get(i.uid)
      const pane = !def || (i.pane ?? (def.overlay ? 'main' : i.uid)) === 'main' ? 'main' : i.pane && ids.has(i.pane) ? i.pane : i.uid
      let r: IndResult = { inst: i, def, out: old?.out ?? null, pane }
      if (!def) r = { ...r, out: null, error: i.id.startsWith('script:') ? 'This script was deleted or has an error.' : 'Unknown indicator.' }
      else if (def.real && shaped && !aligned) r = { ...r, out: null, error: 'Not for this chart type' }
      else if (i.hidden && old && !all) { /* keep */ }
      else if (heavy || !def.heavy || !old?.out) {
        try {
          const p = { ...defaults(def), ...i.params }
          const ext = i.tf && !def.own && iv(i.tf).ms > this.iv.ms ? this.extra.get(`${this.cell.symbol}|${i.tf}`) : null
          if (ext) {
            const hb = this.line(ext.s, this.cell.symbol, iv(i.tf!))
            r.out = hb.length ? projectHTF(def.calc(makeCtx(hb, { ms: iv(i.tf!).ms, up: s.up, down: s.down, days }), p), hb, bars, i.wait ?? true) : null
            if (ext.s.status === 'error') r.error = ext.s.error?.message
          } else r.out = def.calc((def.real && shaped) || (i.id === 'since' && aligned) ? (real ??= makeCtx(this.raw, { ms: this.iv.ms, done, up: s.up, down: s.down, view: this.view, extra, days })) : ctx, p)
        } catch (e) { const q = errorOf(e); r.out = null; r.error = q.line ? `Line ${q.line}: ${q.msg}` : q.msg }
      }
      r.out?.plots.forEach(p => extra.set(`ind:${i.uid}:${p.k}`, p.v))
      next.set(i.uid, r)
    }
    this.results = next
    this.cost = performance.now() - t0
    this.push()
    this.emit()
  }
  private push() {
    const c = this.chart
    if (!c) return
    c.live = !!this.series?.live && !this.env.replay.on
    c.done = this.done
    c.fine = this.adj
    const v: IndView[] = []
    for (const r of this.results.values()) if (r.def && r.out && !r.inst.hidden) v.push({ id: r.inst.uid, pane: r.pane, underlay: r.def.underlay && r.pane === 'main', overlay: r.def.overlay, plots: r.def.plots, out: r.out, style: r.inst.style })
    // Keep an empty pane for a hidden indicator, so that hiding does not rearrange the chart.
    for (const r of this.results.values()) if (r.pane !== 'main' && (r.inst.hidden || !r.out) && !v.some(q => q.pane === r.pane)) v.push({ id: r.inst.uid, pane: r.pane, overlay: false, plots: [], out: { plots: [] }, style: {} })
    if (this.trades && this.bars === this.raw) v.push({ id: '__trades', pane: 'main', overlay: true, plots: [], out: { plots: [], ...tradeMarks(this.trades, this.env.settings.up, this.env.settings.down, this.raw) }, style: {} })
    if (this.marks.length && this.bars === this.raw) { const at = new Map(this.raw.map((b, i) => [b.t, i])); v.push({ id: '__marks', pane: 'main', overlay: true, plots: [], style: {}, out: { plots: [], markers: this.marks.flatMap((m): Marker[] => { const i = at.get(m.t); return i === undefined ? [] : [{ i, pos: m.dir === 1 ? 'below' : 'above', shape: m.dir === 1 ? 'up' : 'down', color: m.dir === 1 ? this.env.settings.up : this.env.settings.down, text: m.dir === 1 ? 'Bought' : 'Sold' }] }) } }) }
    c.setInds(v, this.cell.weights)
    c.compares = this.cell.compares.map(q => { const e = this.extra.get(`${q.symbol}|${this.cell.interval}`); return { symbol: q.symbol, color: q.color, v: align(this.bars, this.line(e?.s, q.symbol, this.iv)) } })
    c.events = this.events()
  }
  setTrades(t: Trade[] | null) { if (t !== this.trades) { this.trades = t; this.push() } }
  setMarks(m: { t: number; dir: 1 | -1 }[]) { if (m.length || this.marks.length) { this.marks = m; this.push() } }
  compareState(symbol: string) { return this.extra.get(`${symbol}|${this.cell.interval}`)?.s }

  /** Called by the chart when the visible range changes. */
  onView(a: number, b: number) {
    this.view = [a, b]
    if ([...this.results.values()].some(r => r.def?.viewDependent && !r.inst.hidden)) { if (!this.timer) this.timer = setTimeout(() => { this.timer = null; if (!this.dead) this.recomputeView() }, 60) }
    if (this.cell.type === 'footprint') this.prints(a, b)
  }
  private recomputeView() {
    const s = this.env.settings, ctx = makeCtx(this.bars, { ms: this.iv.ms, up: s.up, down: s.down, view: this.view })
    for (const r of this.results.values()) if (r.def?.viewDependent && !r.inst.hidden) r.out = r.def.calc(ctx, { ...defaults(r.def), ...r.inst.params })
    this.push()
  }

  /* ------------------------------------------------------------ footprint */

  /** The finer interval that footprints are built from. */
  get printInterval(): string | null {
    const p = providerOf(this.cell.symbol)
    if (!p) return null
    const opts = ['1s', '5s', '15s', '1m', '5m', '15m', '30m', '1h'].map(iv).filter(i => i.ms * 4 <= this.iv.ms && this.iv.ms % i.ms === 0 && baseInterval(i, p.intervals))
    return (opts.find(i => this.iv.ms / i.ms <= 75) ?? opts[0])?.key ?? null
  }
  private prints(a: number, b: number) {
    const key = this.printInterval
    if (!key || !this.raw.length || !this.chart) return
    if (!this.sub || this.sub.symbol !== this.cell.symbol || this.sub.interval.key !== key) {
      this.subOff?.(); if (this.sub) release(this.sub)
      this.sub = getSeries(this.cell.symbol, key)
      this.chart.prints = new Map()
      let wait: ReturnType<typeof setTimeout> | null = null
      this.subOff = this.sub.on(() => { wait ??= setTimeout(() => { wait = null; if (!this.dead) this.fillPrints() }, 300) })
    }
    const from = this.raw[a]?.t
    if (from !== undefined && b - a < 80) void this.sub.until(from, 12000).then(() => this.fillPrints())
  }
  private fillPrints() {
    const c = this.chart, s = this.sub
    if (!c || !s?.bars.length || this.cell.type !== 'footprint') return
    const [a, b] = c.visible, vis = this.raw.slice(a, b + 1)
    if (!vis.length) return
    const avg = vis.reduce((x, q) => x + q.h - q.l, 0) / vis.length, step = niceStep(avg / 10 || vis[0].c * 1e-4)
    const m = new Map(c.prints)
    let j = 0
    for (const q of vis) {
      const end = bucketEnd(q.t, this.iv)
      const k = m.get(q.t)
      // Finished bars do not change unless the row size does.
      if (k && k.step === step && end < Date.now() - 1000) continue
      while (j < s.bars.length && s.bars[j].t < q.t) j++
      if (j > 0 && s.bars[0].t > q.t) continue
      let z = j
      while (z < s.bars.length && s.bars[z].t < end) z++
      if (z > j) m.set(q.t, footprint(s.bars.slice(j, z), step))
    }
    c.prints = m
    c.draw(2)
  }

  destroy() {
    this.dead = true
    if (this.timer) clearTimeout(this.timer)
    cancelAnimationFrame(this.raf)
    this.off?.(); if (this.series) release(this.series)
    this.subOff?.(); if (this.sub) release(this.sub)
    for (const v of this.extra.values()) { v.off(); release(v.s) }
    this.extra.clear(); this.subs.clear(); this.chart = null
  }
}

function tradeMarks(ts: Trade[], up: string, down: string, bars: Bar[]): Partial<IndicatorOutput> {
  const markers: Marker[] = []
  // Trades were found on an earlier copy of the bars; more history may have been added in front since.
  const at = new Map(bars.map((b, i) => [b.t, i]))
  const segs = []
  for (const t of ts.slice(-600)) {
    const a = at.get(t.t1), b = at.get(t.t2)
    if (a === undefined) continue
    markers.push({ i: a, pos: t.dir === 1 ? 'below' : 'above', shape: t.dir === 1 ? 'up' : 'down', color: t.dir === 1 ? up : down, text: t.dir === 1 ? 'Long' : 'Short' })
    if (b === undefined) continue
    segs.push({ i1: a, p1: t.p1, i2: b, p2: t.p2, color: t.pnl > 0 ? up : down, width: 1.5, dash: [3, 3] })
    if (!t.open) markers.push({ i: b, pos: t.dir === 1 ? 'above' : 'below', shape: 'circle', color: C.gray, text: `${t.pnlPct >= 0 ? '+' : ''}${t.pnlPct.toFixed(1)}%` })
  }
  return { markers, segs }
}

/** Live charts by cell id, so that panels can read the active chart. */
export const runtimes = new Map<string, CellRuntime>()
const waiting = new Set<() => void>()
export function register(id: string, r: CellRuntime | null) { if (r) runtimes.set(id, r); else runtimes.delete(id); waiting.forEach(f => f()) }
export const onRuntimes = (f: () => void) => { waiting.add(f); return () => { waiting.delete(f) } }
export { fetchBars, same }
