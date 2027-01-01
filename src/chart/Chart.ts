/** Canvas chart: panes, scales, series, indicators, drawings and pointer handling. No framework, no DOM inside. */
import { alpha } from '../engine/indicators'
import { future, type Future } from '../engine/calendar'
import { bucketEnd, DAY, iv, type Interval } from '../engine/intervals'
import { niceStep, type Footprint } from '../engine/profile'
import type { Arr, Bar, IndicatorOutput, Marker, PlotDef, PlotType } from '../engine/types'
import { compact, DEFAULT_STYLE, hit, paint, toolById, type Drawing, type DrawStyle, type Prim, type Proj, type Pt, type XY } from './drawings'

export const CHART_TYPES = ['candles', 'hollow', 'volcandles', 'bars', 'line', 'step', 'area', 'baseline', 'hlc', 'highlow', 'columns', 'heikin', 'renko', 'range', 'linebreak', 'kagi', 'pnf', 'footprint'] as const
export type ChartType = (typeof CHART_TYPES)[number]
export type ScaleMode = 'linear' | 'log' | 'pct'
export interface Theme { bg: string; grid: string; line: string; text: string; muted: string; label: string; labelText: string; up: string; down: string; accent: string }
export interface PlotStyle { color?: string; width?: number; type?: PlotType; hidden?: boolean }
export interface IndView { id: string; pane: string; underlay?: boolean; overlay: boolean; plots: PlotDef[]; out: IndicatorOutput; style: Record<string, PlotStyle> }
export interface PriceLine { id: string; price: number; color: string; text: string; dash?: number[]; drag?: boolean }
export interface Compare { symbol: string; color: string; v: Arr }
export interface PaneBox { id: string; top: number; h: number }
export interface Hover { i: number; t: number; price: number | null; pane: string; x: number; y: number; inside: boolean }
export interface ChartEvents {
  hover?(h: Hover | null): void
  view?(from: number, to: number): void
  more?(): void
  panes?(p: PaneBox[], axisW: number): void
  drawn?(d: Drawing): void
  edited?(d: Drawing): void
  select?(id: string | null): void
  context?(x: number, y: number, price: number, drawing: string | null): void
  editText?(d: Drawing): void
  lineMoved?(id: string, price: number): void
  focus?(): void
  weights?(w: Record<string, number>): void
  toolDone?(): void
  scaleAuto?(auto: boolean): void
  pick?(t: number): void
}

interface Pane { id: string; top: number; h: number; weight: number; min: number; max: number; auto: boolean }
type Drag =
  | { k: 'pan'; x: number; y: number; right: number; min: number; max: number; pane: Pane; moved: boolean }
  | { k: 'yscale'; y: number; min: number; max: number; pane: Pane }
  | { k: 'xscale'; x: number; bw: number }
  | { k: 'split'; y: number; i: number; a: number; b: number }
  | { k: 'handle'; d: Drawing; n: number }
  | { k: 'body'; d: Drawing; orig: Pt[]; x: number; y: number; moved: boolean }
  | { k: 'place'; sx: number; sy: number }
  | { k: 'line'; id: string; price: number }
  | { k: 'pinch'; dist: number; bw: number; mid: number; idx: number }

const FONT = "'IBM Plex Sans', system-ui, sans-serif"
const AXIS_H = 24
const MIN_BW = 0.4, MAX_BW = 220
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))

const offCache = new Map<string, number>()
/** Offset of a timezone in ms at time t, cached by hour. */
export function tzOffset(tz: string, t: number): number {
  if (tz === 'UTC') return 0
  if (tz === 'local') return -new Date(t).getTimezoneOffset() * 6e4
  const key = `${tz}${Math.floor(t / 36e5)}`
  let o = offCache.get(key)
  if (o === undefined) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(t).map(x => [x.type, +x.value]))
    o = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000
    if (offCache.size > 50000) offCache.clear()
    offCache.set(key, o)
  }
  return o
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const p2 = (n: number) => String(n).padStart(2, '0')
export function fmtTime(t: number, tz: string, ms: number): string {
  const d = new Date(t + (ms >= DAY ? 0 : tzOffset(tz, t)))
  const date = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`
  return ms >= DAY ? date : `${date} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}${ms < 6e4 ? `:${p2(d.getUTCSeconds())}` : ''}`
}
/** Decimals needed to show recent prices exactly. */
export function decimals(bars: Bar[]): number {
  let d = 0
  for (let i = Math.max(0, bars.length - 80); i < bars.length; i++) { const s = String(+bars[i].c.toPrecision(10)), k = s.indexOf('.'), e = /e-(\d+)/.exec(s); d = Math.max(d, e ? +e[1] + 2 : k < 0 ? 0 : s.length - k - 1) }
  const p = Math.abs(bars.at(-1)?.c ?? 1)
  // Derived series have endless decimals; keep about six significant digits.
  return Math.min(d, Math.max(2, p > 0 ? 5 - Math.floor(Math.log10(p)) : 2), 10)
}

export class Chart {
  bars: Bar[] = []
  iv: Interval | null = null
  type: ChartType = 'candles'
  mode: ScaleMode = 'linear'
  invert = false
  tz = 'local'
  grid = true
  magnet = false
  dp = 2
  box = 0
  inds: IndView[] = []
  compares: Compare[] = []
  /** Dividends and splits, in the order of their bars. */
  events: { i: number; k: 'D' | 'S'; text: string }[] = []
  drawings: Drawing[] = []
  priceLines: PriceLine[] = []
  prints = new Map<number, Footprint>()
  selected: string | null = null
  hideDrawings = false
  ghostCross: number | null = null
  countdown = true
  live = false
  /** the trading day of the newest bar is over */
  done = false
  picking = false
  watermark = ''
  tool: string | null = null
  toolStyle: Partial<DrawStyle> = {}
  cell = ''
  symbol = ''
  W = 0
  H = 0
  axisW = 62
  bw = 8
  right = 0
  panes: Pane[] = [{ id: 'main', top: 0, h: 100, weight: 3, min: 0, max: 1, auto: true }]

  private base: HTMLCanvasElement
  private over: HTMLCanvasElement
  private g: CanvasRenderingContext2D
  private o: CanvasRenderingContext2D
  private ro: ResizeObserver
  private raf = 0
  private dirty = 0
  private drag: Drag | null = null
  private ptrs = new Map<number, XY>()
  private mouse: XY | null = null
  private draft: Drawing | null = null
  private timer: ReturnType<typeof setInterval>
  private press: ReturnType<typeof setTimeout> | null = null
  private touchCross = false
  private hoverId: string | null = null
  private dpr = 1
  private fresh = true
  private lastView = ''
  private underMax = 1

  constructor(private host: HTMLElement, private ev: ChartEvents, public th: Theme) {
    const mk = () => { const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'; host.appendChild(c); return c }
    this.base = mk(); this.over = mk()
    this.g = this.base.getContext('2d')!; this.o = this.over.getContext('2d')!
    this.over.style.touchAction = 'none'
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    const c = this.over
    c.addEventListener('pointerdown', this.down)
    c.addEventListener('pointermove', this.move)
    c.addEventListener('pointerup', this.up)
    c.addEventListener('pointercancel', this.up)
    c.addEventListener('pointerleave', this.leave)
    c.addEventListener('wheel', this.wheel, { passive: false })
    c.addEventListener('dblclick', this.dbl)
    c.addEventListener('contextmenu', this.ctx)
    this.timer = setInterval(() => { if (this.countdown && this.live) this.draw(1) }, 1000)
    // The observer reports the first size by itself, once the caller holds the finished object.
  }
  destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); clearInterval(this.timer); if (this.press) clearTimeout(this.press); this.base.remove(); this.over.remove() }

  /* ------------------------------------------------------------ data */

  /** `dp` is the number of decimals to show; derived bars should pass that of their source. */
  setBars(bars: Bar[], iv: Interval, reset = false, dp = decimals(bars)) {
    const old = this.bars
    this.iv = iv
    if (reset || this.fresh || !old.length || !bars.length) {
      this.bars = bars
      if (bars.length) { this.reset(); this.fresh = false }
    } else if (bars !== old || bars.length !== this.count) {
      // Keep the same bars on screen when history is added in front; follow new bars only at the live edge.
      const n0 = this.count, f0 = this.first
      let pre = 0
      if (bars[0].t < f0) { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t < f0) lo = m + 1; else hi = m } pre = lo }
      const add = bars.length - n0 - pre
      const edge = this.right >= n0 - 1
      this.bars = bars
      this.right += pre + (edge || bars.length < n0 ? add : 0)
    }
    this.count = bars.length
    this.first = bars[0]?.t ?? 0
    this.dp = dp
    this.draw(2)
  }
  private count = 0
  private first = 0
  reset() {
    // Footprints need wide bars to be readable.
    const fp = this.type === 'footprint'
    this.bw = fp ? clamp(this.bw, 72, 160) : clamp(this.bw, 3, 24)
    this.right = fp ? this.bars.length + 0.5 : this.bars.length - 1 + Math.max(4, Math.min(12, this.plotW / this.bw / 9), this.room(this.inds))
    for (const p of this.panes) p.auto = true
    this.ev.scaleAuto?.(true)
    this.draw(2)
  }
  /** Bars of free space that an area ahead of the last bar needs, at most two fifths of the chart. */
  private room(v: IndView[]) { let k = 0; for (const q of v) for (const c of q.out.cones ?? []) k = Math.max(k, c.i + c.layers[0].lo.length - (this.bars.length - 1) + 1.5); return Math.min(k, (this.plotW / this.bw) * 0.4) }
  setInds(v: IndView[], weights: Record<string, number>) {
    // Make room when such an area appears, but leave a chart alone that the person has moved.
    const more = this.room(v), end = this.bars.length - 1
    if (more > this.room(this.inds) && this.right >= end && this.right < end + more) this.right = end + more
    this.inds = v
    const ids = ['main', ...new Set(v.filter(x => x.pane !== 'main').map(x => x.pane))]
    this.panes = ids.map(id => this.panes.find(p => p.id === id) ?? { id, top: 0, h: 0, weight: weights[id] ?? (id === 'main' ? 3 : 1), min: 0, max: 1, auto: true })
    this.layout()
    this.draw(2)
  }
  get plotW() { return Math.max(10, this.W - this.axisW) }
  get visible(): [number, number] { return [Math.max(0, Math.floor(this.right - this.plotW / this.bw)), Math.min(this.bars.length - 1, Math.ceil(this.right))] }

  /* ------------------------------------------------------------ coordinates */

  xi(i: number) { return this.plotW - (this.right - i) * this.bw }
  ix(x: number) { return this.right - (this.plotW - x) / this.bw }
  private next: { key: string; f: Future } | null = null
  /** Times right of the newest bar. Worked out again when a bar is added. */
  private future(): Future {
    const b = this.bars, i = this.iv ?? iv('1m'), key = `${i.key}|${b.length}|${b[0].t}|${b[b.length - 1].t}|${this.done}`
    if (this.next?.key !== key) this.next = { key, f: future(b, i, this.done) }
    return this.next.f
  }
  timeAt(i: number): number {
    const b = this.bars, n = b.length, ms = this.iv?.ms ?? 6e4
    if (!n) return 0
    if (i >= n - 1) return this.future().time(i - n + 1)
    if (i < 0) return b[0].t + i * ms
    const k = Math.floor(i), f = i - k
    return f ? b[k].t + (b[k + 1].t - b[k].t) * f : b[k].t
  }
  indexAt(t: number): number {
    const b = this.bars, n = b.length, ms = this.iv?.ms ?? 6e4
    if (!n) return 0
    if (t >= b[n - 1].t) return n - 1 + this.future().place(t)
    if (t < b[0].t) return (t - b[0].t) / ms
    let lo = 0, hi = n - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m].t <= t) lo = m; else hi = m - 1 }
    const d = b[lo + 1].t - b[lo].t
    // A drawing made on a finer interval sits on the bar that contains it, not between bars.
    const f = (t - b[lo].t) / (d || 1)
    return d > ms * 1.5 ? lo + Math.min(1, (t - b[lo].t) / ms) * (f > 0.999 ? 1 : 0.5) : lo + f
  }
  private tf(p: number, pane: Pane) { return pane.id === 'main' && this.mode === 'log' ? Math.log(Math.max(1e-12, p)) : p }
  private inv(v: number, pane: Pane) { return pane.id === 'main' && this.mode === 'log' ? Math.exp(v) : v }
  y(p: number, pane: Pane = this.panes[0]): number {
    const a = this.tf(pane.min, pane), b = this.tf(pane.max, pane), f = (this.tf(p, pane) - a) / (b - a || 1)
    return pane.top + pane.h * (this.invert && pane.id === 'main' ? f : 1 - f)
  }
  price(y: number, pane: Pane = this.panes[0]): number {
    const a = this.tf(pane.min, pane), b = this.tf(pane.max, pane), f = (y - pane.top) / pane.h
    return this.inv(a + (b - a) * (this.invert && pane.id === 'main' ? f : 1 - f), pane)
  }
  paneAt(y: number): Pane { return this.panes.find(p => y >= p.top && y < p.top + p.h) ?? this.panes[this.panes.length - 1] }
  fmt = (p: number) => p.toFixed(this.digits(p))
  digits(p: number): number { const a = Math.abs(p); return this.fine && a > 0 && a < 1 ? Math.min(8, Math.max(this.dp, 1 - Math.floor(Math.log10(a)))) : this.dp }
  /** Show more decimals of very small prices. Old ones that were lowered by dividends can be fractions of a cent. */
  fine = false
  private fmtPane(v: number, p: Pane): string {
    if (p.id === 'main') return this.fmt(v)
    const r = p.max - p.min
    return Math.abs(p.max) >= 1e4 || Math.abs(p.min) >= 1e4 ? compact(v) : v.toFixed(r > 50 ? 0 : r > 5 ? 1 : r > 0.5 ? 2 : Math.min(8, 2 - Math.floor(Math.log10(r || 1))))
  }
  private proj(pane: Pane): Proj {
    return { x: t => this.xi(this.indexAt(t)), y: p => this.y(p, pane), t: x => this.timeAt(this.ix(x)), p: y => this.price(y, pane), i: t => this.indexAt(t), w: this.plotW, top: pane.top, h: pane.h, bars: this.bars, fmt: p => this.fmtPane(p, pane), fmtTime: t => fmtTime(t, this.tz, this.iv?.ms ?? 6e4), up: this.th.up, down: this.th.down, text: this.th.text, bg: this.th.bg, bw: this.bw, ms: this.iv?.ms ?? 6e4 }
  }

  /* ------------------------------------------------------------ layout */

  resize() {
    const r = this.host.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return
    const was = this.W
    this.W = r.width; this.H = r.height
    this.dpr = Math.min(3, window.devicePixelRatio || 1)
    for (const c of [this.base, this.over]) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr) }
    if (!was && this.bars.length) this.reset()
    this.layout()
    // Paint now, so that resizing never flashes an empty canvas.
    this.dirty = 2
    this.render()
  }
  private layout() {
    const H = Math.max(40, this.H - AXIS_H), tot = this.panes.reduce((s, p) => s + p.weight, 0)
    let y = 0
    for (const p of this.panes) { p.top = y; p.h = (H * p.weight) / tot; y += p.h }
    this.ev.panes?.(this.panes.map(({ id, top, h }) => ({ id, top, h })), this.axisW)
  }
  draw(level: 1 | 2) {
    this.dirty = Math.max(this.dirty, level)
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render() })
  }

  /* ------------------------------------------------------------ autoscale */

  private style(v: IndView, d: PlotDef) { const s = v.style[d.k] ?? {}; return { color: s.color ?? d.color, width: s.width ?? d.width ?? 1.5, type: s.type ?? d.type ?? 'line', hidden: !!s.hidden, dash: d.dash, custom: !!s.color } }
  private cmpScale(c: Compare, from: number): number {
    for (let i = from; i < this.bars.length; i++) if (!Number.isNaN(c.v[i]) && c.v[i]) return this.bars[i].c / c.v[i]
    return 1
  }
  private autoscale() {
    const [a, b] = this.visible
    this.underMax = 0
    for (const p of this.panes) {
      let lo = Infinity, hi = -Infinity
      const see = (v: number) => { if (v < lo) lo = v; if (v > hi) hi = v }
      if (p.id === 'main') {
        const ln = ['line', 'area', 'step', 'baseline', 'columns'].includes(this.type)
        for (let i = a; i <= b; i++) { const q = this.bars[i]; if (ln) see(q.c); else { see(q.l); see(q.h) } }
        for (const c of this.compares) { const k = this.cmpScale(c, a); for (let i = a; i <= b; i++) if (!Number.isNaN(c.v[i])) see(c.v[i] * k) }
      }
      // Overlays may widen the range, but never so far that the candles turn flat.
      const r = hi - lo, k = this.type === 'footprint' ? 0.1 : 0.75, cap = p.id === 'main' && r > 0 ? [lo - r * k, hi + r * k] : [-Infinity, Infinity]
      for (const v of this.inds) {
        if (v.pane !== p.id) continue
        if (v.underlay && v.pane === 'main') { for (const d of v.out.plots) for (let i = a; i <= b; i++) if (d.v[i] > this.underMax) this.underMax = d.v[i]; continue }
        for (const d of v.out.plots) {
          const def = v.plots.find(q => q.k === d.k)
          if (!def) continue
          const st = this.style(v, def)
          if (st.hidden || st.type === 'none') continue
          for (let i = a; i <= b; i++) { const x = d.v[i]; if (x === x && x >= cap[0] && x <= cap[1]) see(x) }
          if (st.type === 'columns' || st.type === 'hist') see(0)
        }
        if (p.id !== 'main' && v.out.range) { see(v.out.range[0]); see(v.out.range[1]) }
        for (const q of v.out.cones ?? []) for (const y of q.layers) for (let k = Math.max(0, a - q.i - 1); k < y.lo.length && q.i + 1 + k <= this.right; k++) for (const x of [y.lo[k], y.hi[k]]) if (x >= cap[0] && x <= cap[1]) see(x)
      }
      if (!p.auto) continue
      if (!(hi >= lo)) { lo = 0; hi = 1 }
      if (hi === lo) { const e = Math.abs(hi) * 0.01 || 1; lo -= e; hi += e }
      const t = p.h < 90 ? 0.06 : p.id === 'main' ? 0.09 : 0.08
      const A = this.tf(lo, p), B = this.tf(hi, p), d = (B - A) * t
      p.min = this.inv(A - d * (this.inds.some(v => v.underlay && v.pane === p.id) ? 1.6 : 1), p); p.max = this.inv(B + d, p)
    }
  }

  /* ------------------------------------------------------------ render */

  private render() {
    if (this.W < 2) return
    const lvl = this.dirty
    this.dirty = 0
    if (lvl >= 2) {
      if (this.bars.length) { this.right = clamp(this.right, Math.min(5, this.bars.length), this.bars.length - 1 + (this.plotW / this.bw) * 0.9) }
      this.autoscale()
      this.fitAxis()
      const g = this.g
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
      g.fillStyle = this.th.bg
      g.fillRect(0, 0, this.W, this.H)
      if (this.bars.length) this.paintAll(g)
      const [a, b] = this.visible, key = `${a}|${b}|${this.bars.length}`
      if (key !== this.lastView) { this.lastView = key; this.ev.view?.(a, b) }
      if (this.bars.length && this.right - this.plotW / this.bw < 60) this.ev.more?.()
    }
    this.paintOver(this.o)
  }
  /** Widen the price axis when labels need it. */
  private fitAxis() {
    this.g.font = `11px ${FONT}`
    let w = 0
    for (const p of this.panes) w = Math.max(w, this.g.measureText(this.fmtPane(p.max, p)).width, this.g.measureText(this.fmtPane(p.min, p)).width)
    if (this.mode === 'pct') w = Math.max(w, 46)
    const need = Math.max(52, Math.ceil((w + 18) / 6) * 6)
    if (need > this.axisW || need < this.axisW - 12) { this.axisW = need; this.layout(); this.autoscale() }
  }

  private ticks(p: Pane): { v: number; s: string }[] {
    const n = Math.max(2, Math.floor(p.h / 44))
    const out: { v: number; s: string }[] = []
    if (p.id === 'main' && this.mode === 'pct') {
      const ref = this.pctBase(), a = (p.min / ref - 1) * 100, b = (p.max / ref - 1) * 100, st = niceStep((b - a) / n)
      for (let v = Math.ceil(a / st) * st; v <= b; v += st) out.push({ v: ref * (1 + v / 100), s: `${(Math.abs(v) < st / 1e3 ? 0 : v).toFixed(st < 1 ? 2 : st < 10 ? 1 : 0)}%` })
      return out
    }
    if (p.id === 'main' && this.mode === 'log' && p.max / Math.max(1e-12, p.min) > 2.5) {
      let last = Infinity
      for (let e = Math.floor(Math.log10(Math.max(1e-12, p.min))); e <= Math.log10(p.max); e++) for (const m of [1, 1.5, 2, 3, 4, 5, 7]) { const v = m * 10 ** e; if (v < p.min || v > p.max) continue; const y = this.y(v, p); if (Math.abs(last - y) < 30) continue; last = y; out.push({ v, s: this.fmt(v) }) }
      return out
    }
    const st = niceStep((p.max - p.min) / n)
    for (let v = Math.ceil(p.min / st) * st; v <= p.max; v += st) out.push({ v, s: this.fmtPane(Math.abs(v) < st / 1e6 ? 0 : v, p) })
    return out
  }
  private pctBase() { return this.bars[this.visible[0]]?.c || 1 }

  private timeTicks(): { x: number; s: string; major: boolean }[] {
    const [a, b] = this.visible, ms = this.iv?.ms ?? 6e4, intra = ms < DAY
    const c: { i: number; w: number; d: Date }[] = []
    let prev: Date | null = null
    const off = (t: number) => (intra ? tzOffset(this.tz, t) : 0)
    const e = Math.min(Math.floor(this.right), b + Math.ceil(this.plotW / this.bw))
    const stride = Math.max(1, Math.floor((e - a) / 4000))
    for (let i = Math.max(0, a - 1); i <= e; i += stride) {
      const t = this.timeAt(i), d = new Date(t + off(t))
      if (prev) {
        const w = d.getUTCFullYear() !== prev.getUTCFullYear() ? 9 : d.getUTCMonth() !== prev.getUTCMonth() ? 8 : d.getUTCDate() !== prev.getUTCDate() ? 7 : d.getUTCHours() !== prev.getUTCHours() ? (d.getUTCHours() % 12 === 0 ? 6 : d.getUTCHours() % 6 === 0 ? 5.5 : d.getUTCHours() % 3 === 0 ? 5 : 4) : d.getUTCMinutes() !== prev.getUTCMinutes() ? (d.getUTCMinutes() % 30 === 0 ? 3.5 : d.getUTCMinutes() % 15 === 0 ? 3 : d.getUTCMinutes() % 5 === 0 ? 2.5 : 2) : d.getUTCSeconds() % 15 === 0 ? 1.5 : 1
        c.push({ i, w, d })
      }
      prev = d
    }
    c.sort((x, y) => y.w - x.w || x.i - y.i)
    const out: { x: number; s: string; major: boolean }[] = []
    const gap = Math.max(58, this.plotW / 14)
    // Once one weight class is too dense to fit, finer ones cannot add anything useful.
    for (const q of c) {
      const x = this.xi(q.i)
      if (x < 18 || x > this.plotW - 14 || out.some(o => Math.abs(o.x - x) < gap)) continue
      const { d, w } = q
      out.push({ x, major: w >= 7, s: w >= 9 ? String(d.getUTCFullYear()) : w >= 8 ? MON[d.getUTCMonth()] : w >= 7 ? String(d.getUTCDate()) : ms < 6e4 && w < 2 ? `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}` : `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` })
    }
    return out
  }

  private paintAll(g: CanvasRenderingContext2D) {
    const { th, plotW } = this, tt = this.timeTicks()
    for (const p of this.panes) {
      g.save()
      g.beginPath(); g.rect(0, p.top, plotW, p.h); g.clip()
      if (this.grid) {
        g.strokeStyle = th.grid; g.lineWidth = 1; g.setLineDash([])
        g.beginPath()
        for (const t of tt) { const x = Math.round(t.x) + 0.5; g.moveTo(x, p.top); g.lineTo(x, p.top + p.h) }
        for (const t of this.ticks(p)) { const y = Math.round(this.y(t.v, p)) + 0.5; g.moveTo(0, y); g.lineTo(plotW, y) }
        g.stroke()
      }
      const mine = this.inds.filter(v => v.pane === p.id)
      for (const v of mine) this.paintBack(g, v, p)
      for (const v of mine) if (v.underlay && p.id === 'main') this.paintPlots(g, v, p)
      if (p.id === 'main') {
        if (this.watermark && p.h > 200 && plotW > 360) { g.fillStyle = alpha(th.muted, 0.09); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${Math.min(64, plotW / 9)}px ${FONT}`; g.fillText(this.watermark, plotW / 2, p.top + p.h / 2) }
        this.paintSeries(g, p)
        this.compares.forEach(c => { const k = this.cmpScale(c, this.visible[0]); this.line(g, c.v, p, c.color, 1.5, undefined, undefined, k) })
      }
      for (const v of mine) if (!(v.underlay && p.id === 'main')) this.paintPlots(g, v, p)
      for (const v of mine) this.paintFront(g, v, p)
      if (p.id === 'main') this.paintEvents(g, p)
      if (!this.hideDrawings) for (const d of this.drawings) if (!d.hidden && d.pane === p.id && d.id !== this.selected) paint(g, this.prims(d, p), FONT)
      g.restore()
    }
    // Axes
    g.fillStyle = th.bg
    g.fillRect(plotW, 0, this.axisW, this.H)
    g.fillRect(0, this.H - AXIS_H, this.W, AXIS_H)
    g.strokeStyle = th.line; g.lineWidth = 1; g.setLineDash([])
    g.beginPath()
    g.moveTo(Math.round(plotW) + 0.5, 0); g.lineTo(Math.round(plotW) + 0.5, this.H)
    g.moveTo(0, this.H - AXIS_H + 0.5); g.lineTo(this.W, this.H - AXIS_H + 0.5)
    for (const p of this.panes.slice(1)) { g.moveTo(0, Math.round(p.top) + 0.5); g.lineTo(this.W, Math.round(p.top) + 0.5) }
    g.stroke()
    g.font = `11px ${FONT}`; g.textBaseline = 'middle'
    for (const p of this.panes) {
      g.fillStyle = th.muted; g.textAlign = 'left'
      for (const t of this.ticks(p)) { const y = this.y(t.v, p); if (y > p.top + 8 && y < p.top + p.h - 7) g.fillText(t.s, plotW + 8, y) }
    }
    g.textAlign = 'center'
    for (const t of tt) { g.fillStyle = t.major ? th.text : th.muted; g.font = `${t.major ? '500 ' : ''}11px ${FONT}`; g.fillText(t.s, t.x, this.H - AXIS_H / 2 + 1) }
    this.axisValues(g)
  }

  /** Small badges at the foot of the prices. Where they would touch each other they become dots, and then nothing. */
  private paintEvents(g: CanvasRenderingContext2D, p: Pane) {
    const [a, b] = this.visible, { th } = this, on = this.events.filter(e => e.i >= a && e.i <= b), y = p.top + p.h - 11
    if (!on.length || p.h < 90) return
    const room = on.length > 1 ? ((on[on.length - 1].i - on[0].i) / (on.length - 1)) * this.bw : 99
    for (const k of ['D', 'S'] as const) for (const e of on) {
      if (e.k !== k || (k === 'D' && room < 5)) continue
      const x = this.xi(e.i), c = k === 'S' ? th.accent : th.muted, big = k === 'S' || room >= 17
      g.beginPath(); g.arc(x, y, big ? 7 : 2, 0, 7)
      if (!big) { g.fillStyle = c; g.fill(); continue }
      g.fillStyle = th.bg; g.fill(); g.strokeStyle = c; g.lineWidth = 1; g.setLineDash([]); g.stroke()
      g.fillStyle = k === 'S' ? th.accent : th.text; g.font = `600 9px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(k, x, y + 0.5)
    }
  }
  /** What was paid on the bar under the pointer. */
  private tellEvents(g: CanvasRenderingContext2D, i: number, p: Pane, mx: number, my: number) {
    // A badge is wider than its bar. On it, the nearest payment counts.
    if (Math.abs(my - (p.top + p.h - 11)) < 16 && !this.events.some(e => e.i === i)) { const near = this.events.reduce<number | null>((m, e) => (m === null || Math.abs(this.xi(e.i) - mx) < Math.abs(this.xi(m) - mx) ? e.i : m), null); if (near !== null && Math.abs(this.xi(near) - mx) <= 9) i = near }
    const s = this.events.filter(e => e.i === i).map(e => e.text)
    if (!s.length || p.h < 90) return
    g.font = `500 11px ${FONT}`
    const w = Math.max(...s.map(t => g.measureText(t).width)) + 14, h = s.length * 15 + 6, x = clamp(this.xi(i) - w / 2, 2, this.plotW - w - 2), y = p.top + p.h - 24 - h
    g.fillStyle = this.th.label; g.beginPath(); g.roundRect(x, y, w, h, 3); g.fill()
    g.fillStyle = this.th.labelText; g.textAlign = 'left'; g.textBaseline = 'middle'; s.forEach((t, k) => g.fillText(t, x + 7, y + 11 + k * 15))
  }

  /** Latest indicator values on the price axis, nudged apart so that they never overlap. */
  private axisValues(g: CanvasRenderingContext2D) {
    const e = this.bars.length - 1
    for (const p of this.panes) {
      const L: { y: number; s: string; c: string }[] = []
      for (const v of this.inds) {
        if (v.pane !== p.id || (v.underlay && p.id === 'main')) continue
        for (const d of v.out.plots) {
          const def = v.plots.find(q => q.k === d.k)
          if (!def) continue
          const st = this.style(v, def), x = d.v[e]
          if (st.hidden || st.type === 'none' || st.type === 'dots' || x !== x || x === undefined) continue
          const y = this.y(x, p)
          if (y > p.top + 4 && y < p.top + p.h - 4) L.push({ y, s: this.fmtPane(x, p), c: (!st.custom && d.colors?.[e]) || st.color })
        }
      }
      for (const c of p.id === 'main' ? this.compares : []) { const k = this.cmpScale(c, this.visible[0]), x = c.v[e] * k; if (x === x) L.push({ y: this.y(x, p), s: `${((c.v[e] / (this.bars[this.visible[0]].c / k) - 1) * 100).toFixed(2)}%`, c: c.color }) }
      if (L.length > 12) continue
      const taken: number[] = p.id === 'main' ? [this.y(this.bars[e].c, p)] : []
      L.sort((a, b) => a.y - b.y)
      for (const q of L) {
        let y = q.y
        for (let k = 0; k < 8 && taken.some(z => Math.abs(z - y) < 15); k++) y += q.y >= (taken[0] ?? 0) ? 3 : -3
        // No room close to the real value: the legend still shows it.
        if (taken.some(z => Math.abs(z - y) < 15)) continue
        taken.push(y)
        this.tag(g, y, q.s, q.c, '#fff')
      }
    }
  }
  private tag(g: CanvasRenderingContext2D, y: number, s: string, bg: string, fg: string, sub?: string) {
    const h = sub ? 30 : 16
    g.fillStyle = bg.startsWith('rgba') ? bg.replace(/,[\d.]+\)$/, ',1)') : bg
    g.beginPath(); g.roundRect(this.plotW + 1, y - 8, this.axisW - 3, h, 2); g.fill()
    g.fillStyle = fg; g.font = `500 11px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'
    g.fillText(s, this.plotW + 8, y + 0.5)
    if (sub) { g.font = `10px ${FONT}`; g.fillText(sub, this.plotW + 8, y + 14) }
  }

  /* ---- price series */

  private barColor(i: number, up: boolean): string {
    for (const v of this.inds) { const c = v.out.barColors?.[i]; if (c) return c }
    return up ? this.th.up : this.th.down
  }
  private paintSeries(g: CanvasRenderingContext2D, p: Pane) {
    const [a, b] = this.visible, { bars, bw } = this, body = bw > 3 ? Math.max(1, Math.round(bw * 0.74) | 1) : Math.max(1, bw * 0.8)
    const T = this.type
    g.setLineDash([])
    if (T === 'line' || T === 'step' || T === 'area' || T === 'baseline' || T === 'hlc') {
      const path = (f: (q: Bar) => number) => { g.beginPath(); for (let i = Math.max(0, a - 1); i <= b; i++) { const x = this.xi(i), y = this.y(f(bars[i]), p); if (i === Math.max(0, a - 1)) g.moveTo(x, y); else { if (T === 'step') g.lineTo(x, this.y(f(bars[i - 1]), p)); g.lineTo(x, y) } } }
      const x0 = this.xi(Math.max(0, a - 1)), x1 = this.xi(b), bot = p.top + p.h
      if (T === 'area') { path(q => q.c); g.lineTo(x1, bot); g.lineTo(x0, bot); g.closePath(); const gr = g.createLinearGradient(0, p.top, 0, bot); gr.addColorStop(0, alpha(this.th.accent, 0.3)); gr.addColorStop(1, alpha(this.th.accent, 0.02)); g.fillStyle = gr; g.fill() }
      if (T === 'baseline') {
        const m = bars[a].c, ym = this.y(m, p)
        for (const [c, t, h] of [[this.th.up, p.top, ym - p.top], [this.th.down, ym, bot - ym]] as const) { g.save(); g.beginPath(); g.rect(0, t, this.plotW, Math.max(0, h)); g.clip(); path(q => q.c); g.strokeStyle = c; g.lineWidth = 1.8; g.stroke(); g.lineTo(x1, ym); g.lineTo(x0, ym); g.closePath(); g.fillStyle = alpha(c, 0.14); g.fill(); g.restore() }
        return
      }
      if (T === 'hlc') {
        path(q => q.h); for (let i = b; i >= Math.max(0, a - 1); i--) g.lineTo(this.xi(i), this.y(bars[i].c, p)); g.fillStyle = alpha(this.th.up, 0.16); g.fill()
        path(q => q.l); for (let i = b; i >= Math.max(0, a - 1); i--) g.lineTo(this.xi(i), this.y(bars[i].c, p)); g.fillStyle = alpha(this.th.down, 0.16); g.fill()
      }
      path(q => q.c); g.strokeStyle = this.th.accent; g.lineWidth = 1.8; g.lineJoin = 'round'; g.stroke()
      return
    }
    if (T === 'kagi') {
      // Thick above the last shoulder, thin below the last waist
      let thick = true, hi = -Infinity, lo = Infinity
      for (let i = Math.max(0, a - 30); i <= b; i++) {
        const q = bars[i], x = this.xi(i), pq = bars[i - 1], up = q.c > q.o
        const flip = up && !thick && pq && q.c > hi ? hi : !up && thick && pq && q.c < lo ? lo : NaN
        const seg = (y1: number, y2: number, t: boolean) => { g.strokeStyle = t ? this.th.up : this.th.down; g.lineWidth = t ? 3 : 1.5; g.beginPath(); g.moveTo(x, this.y(y1, p)); g.lineTo(x, this.y(y2, p)); g.stroke() }
        if (flip === flip) { seg(q.o, flip, thick); thick = !thick; seg(flip, q.c, thick) } else seg(q.o, q.c, thick)
        if (up) hi = q.c; else lo = q.c
        if (i < b) { g.beginPath(); g.moveTo(x, this.y(q.c, p)); g.lineTo(this.xi(i + 1), this.y(q.c, p)); g.stroke() }
      }
      return
    }
    if (T === 'pnf') {
      const bx = this.box || 1
      for (let i = a; i <= b; i++) {
        const q = bars[i], up = q.c > q.o, x = this.xi(i), r = Math.max(1, bw * 0.38)
        g.strokeStyle = up ? this.th.up : this.th.down; g.lineWidth = 1.5
        const n = Math.min(400, Math.round((q.h - q.l) / bx))
        g.beginPath()
        for (let k = 0; k <= n; k++) {
          const y = this.y(q.l + k * bx, p), ry = Math.min(r * 1.4, Math.abs(this.y(q.l, p) - this.y(q.l + bx, p)) * 0.45)
          if (up) { g.moveTo(x - r, y - ry); g.lineTo(x + r, y + ry); g.moveTo(x - r, y + ry); g.lineTo(x + r, y - ry) } else { g.moveTo(x + r, y); g.ellipse(x, y, r, Math.max(0.5, ry), 0, 0, 7) }
        }
        g.stroke()
      }
      return
    }
    if (T === 'footprint' && bw >= 26) { this.paintFootprint(g, p, a, b); return }
    let vm = 1
    if (T === 'volcandles') { vm = 0; for (let i = a; i <= b; i++) vm = Math.max(vm, bars[i].v) }
    for (let i = a; i <= b; i++) {
      const q = bars[i], up = q.c >= q.o, x = this.xi(i), c = this.barColor(i, up)
      const yo = this.y(q.o, p), yc = this.y(q.c, p), yh = this.y(q.h, p), yl = this.y(q.l, p)
      const X = Math.round(x), w = T === 'volcandles' ? Math.max(1, body * (0.15 + 0.85 * Math.sqrt(q.v / (vm || 1)))) : body
      g.fillStyle = c
      if (T === 'columns') { const z = p.top + p.h; g.fillStyle = alpha2(c, 0.75); g.fillRect(x - w / 2, yc, w, z - yc); continue }
      if (T === 'bars') { const k = Math.max(1, Math.min(3, bw * 0.16)); g.fillRect(X - k / 2, Math.min(yh, yl), k, Math.max(1, Math.abs(yl - yh))); g.fillRect(x - bw * 0.36, yo - k / 2, bw * 0.36, k); g.fillRect(x, yc - k / 2, bw * 0.36, k); continue }
      if (T === 'highlow') { g.fillRect(x - w / 2, Math.min(yh, yl), w, Math.max(1, Math.abs(yl - yh))); if (bw > 44) { g.font = `10px ${FONT}`; g.textAlign = 'center'; g.fillStyle = this.th.text; g.textBaseline = 'bottom'; g.fillText(this.fmt(q.h), x, yh - 2); g.textBaseline = 'top'; g.fillText(this.fmt(q.l), x, yl + 2) } continue }
      const top = Math.min(yo, yc), h = Math.max(1, Math.abs(yc - yo))
      if (bw > 1.6) { g.fillRect(X - 0.5, Math.min(yh, yl), 1, top - Math.min(yh, yl)); g.fillRect(X - 0.5, top + h, 1, Math.max(yh, yl) - top - h) } else { g.fillRect(x - 0.5, Math.min(yh, yl), Math.max(0.6, bw * 0.7), Math.max(1, Math.abs(yl - yh))); continue }
      if (T === 'hollow' && i > 0) {
        const hc = this.barColor(i, q.c >= bars[i - 1].c)
        if (q.c > q.o && w > 3) { g.strokeStyle = hc; g.lineWidth = 1.2; g.strokeRect(X - w / 2 + 0.6, top + 0.6, w - 1.2, Math.max(0.5, h - 1.2)); continue }
        g.fillStyle = hc
      }
      g.fillRect(X - w / 2, top, w, h)
    }
  }
  private paintFootprint(g: CanvasRenderingContext2D, p: Pane, a: number, b: number) {
    for (let i = a; i <= b; i++) {
      const q = this.bars[i], f = this.prints.get(q.t), x = this.xi(i), up = q.c >= q.o, col = up ? this.th.up : this.th.down
      const L = x - this.bw * 0.47, w = this.bw * 0.94
      g.fillStyle = col
      g.fillRect(L, Math.min(this.y(q.o, p), this.y(q.c, p)), 3, Math.max(1, Math.abs(this.y(q.o, p) - this.y(q.c, p))))
      g.fillRect(L + 1, this.y(q.h, p), 1, this.y(q.l, p) - this.y(q.h, p))
      if (!f) continue
      const mx = Math.max(...f.cells.map(c => Math.max(c.buy, c.sell)), 1e-9)
      const rh = Math.abs(this.y(f.cells[0]?.p ?? 0, p) - this.y((f.cells[0]?.p ?? 0) + f.step, p))
      const txt = rh >= 11 && this.bw >= 74
      g.textBaseline = 'middle'; g.font = `${Math.min(11, rh - 1)}px ${FONT}`
      for (const c of f.cells) {
        const y = this.y(c.p + f.step, p), h = Math.max(1, rh - 1), half = (w - 6) / 2, mx2 = L + 6 + half
        g.fillStyle = alpha(this.th.down, 0.12 + (0.6 * c.sell) / mx); g.fillRect(txt ? L + 6 : mx2 - (half * c.sell) / mx, y, txt ? half - 1 : (half * c.sell) / mx, h)
        g.fillStyle = alpha(this.th.up, 0.12 + (0.6 * c.buy) / mx); g.fillRect(mx2, y, txt ? half - 1 : (half * c.buy) / mx, h)
        if (c.p === f.poc) { g.strokeStyle = this.th.text; g.lineWidth = 1; g.strokeRect(L + 6.5, y + 0.5, w - 8, h - 1) }
        if (txt) { g.fillStyle = this.th.text; g.textAlign = 'right'; g.fillText(c.sell < mx / 500 ? '0' : compact(c.sell), mx2 - 5, y + h / 2); g.textAlign = 'left'; g.fillText(c.buy < mx / 500 ? '0' : compact(c.buy), mx2 + 4, y + h / 2) }
      }
      if (this.bw >= 48) { g.textAlign = 'center'; g.textBaseline = 'top'; g.font = `500 10px ${FONT}`; g.fillStyle = f.delta >= 0 ? this.th.up : this.th.down; g.fillText(`Δ ${compact(f.delta)}`, x, this.y(q.l, p) + 5); g.fillStyle = this.th.muted; g.fillText(compact(f.vol), x, this.y(q.l, p) + 17) }
    }
  }

  /* ---- indicators */

  private yv(v: IndView, p: Pane) {
    if (v.underlay && p.id === 'main') { const h = Math.min(p.h * 0.2, 140), b = p.top + p.h; return (x: number) => b - (x / (this.underMax || 1)) * h }
    return (x: number) => this.y(x, p)
  }
  private line(g: CanvasRenderingContext2D, v: Arr, p: Pane, color: string, w: number, colors?: (string | null)[], dash?: number[], k = 1, yf = (x: number) => this.y(x, p), step = false, split = false) {
    const [a, b] = this.visible
    g.lineWidth = w; g.setLineDash(dash ?? []); g.lineJoin = 'round'
    let on = false, cur = ''
    for (let i = Math.max(0, a - 1); i <= Math.min(v.length - 1, b); i++) {
      const c = colors ? colors[i] : color
      if (v[i] !== v[i] || c === null) { if (on) { g.stroke(); on = false } continue }
      const x = this.xi(i), y = yf(v[i] * k), col = c ?? color
      if (!on || col !== cur) {
        if (on) g.stroke()
        g.strokeStyle = cur = col
        g.beginPath()
        // Start from the previous point so that colour changes leave no gap, unless the line jumps.
        if (on && colors && !split) g.moveTo(this.xi(i - 1), yf(v[i - 1] * k)); else g.moveTo(x, y)
        on = true
      }
      if (step && !(split && i > 0 && colors?.[i] !== colors?.[i - 1])) g.lineTo(x, yf(v[i - 1] * k))
      g.lineTo(x, y)
    }
    if (on) g.stroke()
    g.setLineDash([])
  }
  private ref(v: IndView, r: string | number): (i: number) => number {
    if (typeof r === 'number') return () => r
    if (r === 'close') return i => this.bars[i].c
    const d = v.out.plots.find(p => p.k === r)
    return d ? i => d.v[i] : () => NaN
  }
  private paintBack(g: CanvasRenderingContext2D, v: IndView, p: Pane) {
    const [a, b] = this.visible, { out } = v, yf = this.yv(v, p)
    if (out.bg) for (let i = a; i <= b; i++) { const c = out.bg[i]; if (c) { let j = i; while (j < b && out.bg[j + 1] === c) j++; g.fillStyle = c; g.fillRect(this.xi(i) - this.bw / 2, p.top, (j - i + 1) * this.bw, p.h); i = j } }
    for (const f of out.fills ?? []) {
      const hid = [f.a, f.b].some(r => typeof r === 'string' && v.style[r]?.hidden)
      if (hid) continue
      const A = this.ref(v, f.a), B = this.ref(v, f.b)
      let s = -1, sign = 0
      const flush = (e: number) => { if (s < 0) return; g.beginPath(); for (let i = s; i <= e; i++) { const x = this.xi(i), y = yf(A(i)); if (i === s) g.moveTo(x, y); else g.lineTo(x, y) } for (let i = e; i >= s; i--) g.lineTo(this.xi(i), yf(B(i))); g.closePath(); g.fillStyle = sign >= 0 ? f.color : f.color2 ?? f.color; g.fill() }
      for (let i = Math.max(0, a - 1); i <= b; i++) {
        const x = A(i), y = B(i)
        if (x !== x || y !== y) { flush(i - 1); s = -1; continue }
        const q = f.color2 ? Math.sign(x - y) : 1
        if (s < 0) { s = i; sign = q } else if (f.color2 && q !== sign && q !== 0) { flush(i); s = i; sign = q }
      }
      flush(b)
    }
    for (const q of out.profiles ?? []) this.paintProfile(g, q, p)
    for (const q of out.boxes ?? []) {
      const x1 = this.xi(q.i1) - this.bw / 2, x2 = q.extend ? this.plotW : this.xi(q.i2) + this.bw / 2
      if (x2 < 0 || x1 > this.plotW) continue
      const y1 = yf(q.p1), y2 = yf(q.p2), t = Math.min(y1, y2), h = Math.max(1, Math.abs(y2 - y1))
      g.fillStyle = q.fill; g.fillRect(x1, t, x2 - x1, h)
      if (q.stroke) { g.strokeStyle = q.stroke; g.lineWidth = 1; g.strokeRect(x1 + 0.5, t + 0.5, x2 - x1 - 1, h - 1) }
      if (q.text && h > 9) { g.font = `10px ${FONT}`; g.fillStyle = this.th.muted; g.textAlign = q.extend ? 'right' : 'left'; g.textBaseline = 'top'; g.fillText(q.text, q.extend ? this.plotW - 5 : Math.max(4, x1 + 4), t + 2) }
    }
    for (const q of out.cones ?? []) {
      const end = q.i + q.layers[0].lo.length
      if (this.xi(end) < 0 || this.xi(q.i) > this.plotW) continue
      for (const y of q.layers) { g.beginPath(); g.moveTo(this.xi(q.i), yf(q.p)); y.hi.forEach((v, k) => g.lineTo(this.xi(q.i + 1 + k), yf(v))); for (let k = y.lo.length - 1; k >= 0; k--) g.lineTo(this.xi(q.i + 1 + k), yf(y.lo[k])); g.closePath(); g.fillStyle = y.fill; g.fill() }
      const o = q.layers[0], x = Math.min(this.plotW - 4, this.xi(end))
      g.font = `10px ${FONT}`; g.fillStyle = this.th.text; g.textAlign = 'right'
      g.textBaseline = 'bottom'; g.fillText(this.fmt(o.hi.at(-1)!), x, yf(o.hi.at(-1)!) - 3)
      g.textBaseline = 'top'; g.fillText(this.fmt(o.lo.at(-1)!), x, yf(o.lo.at(-1)!) + 3)
    }
    for (const q of out.hlines ?? []) { const y = Math.round(yf(q.v)) + 0.5; g.strokeStyle = q.color ?? alpha(this.th.muted, 0.45); g.lineWidth = 1; g.setLineDash(q.dash ?? [4, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(this.plotW, y); g.stroke(); g.setLineDash([]) }
  }
  private paintProfile(g: CanvasRenderingContext2D, q: NonNullable<IndicatorOutput['profiles']>[number], p: Pane) {
    const full = q.i2 >= this.bars.length - 1 && q.anchor === 'right'
    const x1 = Math.max(full ? 0 : -1e5, this.xi(q.i1) - this.bw / 2), x2 = full ? this.plotW : this.xi(q.i2) + this.bw / 2, W = (x2 - x1) * q.width
    if (x2 < 0 || x1 > this.plotW) return
    let mx = 0
    for (const r of q.rows) mx = Math.max(mx, r.up + r.dn)
    if (!mx) return
    for (const r of q.rows) {
      const y1 = this.y(r.p2, p), y2 = this.y(r.p1, p), t = Math.min(y1, y2), h = Math.max(1, Math.abs(y2 - y1) - 1), va = r.p2 > q.val && r.p1 < q.vah
      if (q.letters) {
        const s = q.letters[q.rows.indexOf(r)], cw = Math.min(W / mx, 9)
        if (h >= 8 && cw >= 6) { g.font = `${Math.min(10, h)}px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = va ? this.th.text : this.th.muted; for (let k = 0; k < s.length; k++) g.fillText(s[k], x1 + 2 + k * cw, t + h / 2) } else { g.fillStyle = alpha(this.th.accent, va ? 0.5 : 0.25); g.fillRect(x1, t, r.up * cw, h) }
        continue
      }
      const u = (r.up / mx) * W, d = (r.dn / mx) * W, o = va ? 0.5 : 0.22
      g.fillStyle = alpha(this.th.up, o)
      if (q.anchor === 'left') { g.fillRect(x1, t, u, h); g.fillStyle = alpha(this.th.down, o); g.fillRect(x1 + u, t, d, h) } else { g.fillRect(x2 - u, t, u, h); g.fillStyle = alpha(this.th.down, o); g.fillRect(x2 - u - d, t, d, h) }
    }
  }
  private paintPlots(g: CanvasRenderingContext2D, v: IndView, p: Pane) {
    const [a, b] = this.visible, yf = this.yv(v, p)
    for (const d of v.out.plots) {
      const def = v.plots.find(q => q.k === d.k)
      if (!def) continue
      const s = this.style(v, def), col = (i: number) => (s.custom ? s.color : d.colors ? d.colors[i] : s.color)
      if (s.hidden || s.type === 'none') continue
      switch (s.type) {
        case 'columns': case 'hist': {
          const z = yf(0), w = s.type === 'hist' ? Math.max(1, s.width) : Math.max(1, this.bw * 0.74)
          for (let i = a; i <= b; i++) { const x = d.v[i], c = col(i); if (x !== x || !c) continue; const y = yf(x); g.fillStyle = c; g.fillRect(this.xi(i) - w / 2, Math.min(y, z), w, Math.max(1, Math.abs(z - y))) }
          break
        }
        case 'dots': case 'cross': {
          for (let i = a; i <= b; i++) { const x = d.v[i], c = col(i); if (x !== x || !c) continue; const X = this.xi(i), y = yf(x), r = Math.min(s.width, Math.max(1, this.bw * 0.4)); g.fillStyle = g.strokeStyle = c; g.beginPath(); if (s.type === 'dots') { g.arc(X, y, r, 0, 7); g.fill() } else { g.lineWidth = 1.2; g.moveTo(X - r - 1, y); g.lineTo(X + r + 1, y); g.moveTo(X, y - r - 1); g.lineTo(X, y + r + 1); g.stroke() } }
          break
        }
        case 'area': {
          const bot = p.top + p.h
          g.beginPath()
          let x0 = NaN, xe = NaN
          for (let i = Math.max(0, a - 1); i <= b; i++) { if (d.v[i] !== d.v[i]) continue; xe = this.xi(i); if (x0 !== x0) { x0 = xe; g.moveTo(xe, yf(d.v[i])) } else g.lineTo(xe, yf(d.v[i])) }
          if (x0 === x0) { g.lineTo(xe, bot); g.lineTo(x0, bot); g.closePath(); g.fillStyle = alpha2(s.color, 0.18); g.fill() }
          this.line(g, d.v, p, s.color, s.width, s.custom ? undefined : d.colors, s.dash, 1, yf, false, d.split)
          break
        }
        default: this.line(g, d.v, p, s.color, s.width, s.custom ? undefined : d.colors, s.dash, 1, yf, s.type === 'step', d.split)
      }
    }
  }
  private paintFront(g: CanvasRenderingContext2D, v: IndView, p: Pane) {
    const { out } = v, yf = this.yv(v, p)
    for (const q of out.segs ?? []) {
      let x1 = this.xi(q.i1), x2 = this.xi(q.i2), y1 = yf(q.p1), y2 = yf(q.p2)
      const m = (y2 - y1) / (x2 - x1 || 1e-9)
      if (q.extend === 'right' || q.extend === 'both') { const e = this.plotW + 20; if (x2 < e) { y2 += m * (e - x2); x2 = e } }
      if (q.extend === 'left' || q.extend === 'both') { if (x1 > -20) { y1 += m * (-20 - x1); x1 = -20 } }
      if (x2 < 0 || x1 > this.plotW) continue
      g.strokeStyle = q.color; g.lineWidth = q.width ?? 1; g.setLineDash(q.dash ?? [])
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke()
      if (q.text) {
        const f = q.textAt ?? 1, L = Math.max(4, x1), R = Math.min(this.plotW - 4, x2), x = L + (R - L) * f
        g.font = `10px ${FONT}`; g.fillStyle = q.color; g.textBaseline = 'bottom'; g.textAlign = f < 0.3 ? 'left' : f > 0.7 ? 'right' : 'center'
        g.fillText(q.text, x, y1 + m * (x - x1) - 2)
      }
    }
    g.setLineDash([])
    if (out.markers?.length) this.paintMarkers(g, out.markers, p, yf)
  }
  private paintMarkers(g: CanvasRenderingContext2D, ms: Marker[], p: Pane, yf: (v: number) => number) {
    const [a, b] = this.visible, above = new Map<number, number>(), below = new Map<number, number>()
    const taken: { x1: number; x2: number; y: number }[] = []
    for (const m of ms) {
      if (m.i < a || m.i > b) continue
      const bar = this.bars[m.i], x = this.xi(m.i), r = Math.min(m.size ?? 5, Math.max(2.5, this.bw * 0.55))
      let y: number, dir = 0
      if (m.pos === 'at') { y = yf(m.price ?? bar.c); dir = m.shape === 'down' ? -1 : 0 }
      else {
        dir = m.pos === 'above' ? -1 : 1
        const st = dir < 0 ? above : below, off = st.get(m.i) ?? 7
        y = (p.id === 'main' ? this.y(dir < 0 ? bar.h : bar.l, p) : dir < 0 ? p.top + 10 : p.top + p.h - 10) + dir * (off + (m.shape === 'none' ? 0 : r))
        st.set(m.i, off + (m.shape === 'none' ? 0 : r * 2 + 2) + (m.text ? 12 : 0))
      }
      g.fillStyle = g.strokeStyle = m.color
      g.beginPath()
      switch (m.shape) {
        case 'up': g.moveTo(x, y - r); g.lineTo(x + r, y + r * 0.8); g.lineTo(x - r, y + r * 0.8); g.fill(); break
        case 'down': g.moveTo(x, y + r); g.lineTo(x + r, y - r * 0.8); g.lineTo(x - r, y - r * 0.8); g.fill(); break
        case 'circle': g.arc(x, y, r * 0.8, 0, 7); g.fill(); break
        case 'square': g.fillRect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6); break
        case 'diamond': g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.fill(); break
        case 'cross': g.lineWidth = 1.5; g.moveTo(x - r * 0.7, y - r * 0.7); g.lineTo(x + r * 0.7, y + r * 0.7); g.moveTo(x - r * 0.7, y + r * 0.7); g.lineTo(x + r * 0.7, y - r * 0.7); g.stroke(); break
        case 'flag': g.fillRect(x - 0.5, y - r * 2, 1, r * 2); g.fillRect(x, y - r * 2, r * 1.5, r); break
      }
      if (!m.text) continue
      g.font = `${m.shape === 'label' ? '500 ' : ''}10.5px ${FONT}`; g.textAlign = 'center'
      const w = g.measureText(m.text).width
      if (m.shape === 'label') {
        const ly = Math.max(p.top + (p.id === 'main' ? 32 : 10), y - 20), X = clamp(x, w / 2 + 8, this.plotW - w / 2 - 8)
        g.fillStyle = alpha2(m.color, 0.92); g.beginPath(); g.roundRect(X - w / 2 - 6, ly - 8, w + 12, 16, 3); g.fill()
        g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(m.text, X, ly + 0.5)
        continue
      }
      // Skip text that would collide; the shape still marks the bar.
      const ty = y + (dir || 1) * (m.shape === 'none' ? 4 : r + 7)
      if (taken.some(t => Math.abs(t.y - ty) < 11 && t.x1 < x + w / 2 + 2 && t.x2 > x - w / 2 - 2)) continue
      taken.push({ x1: x - w / 2, x2: x + w / 2, y: ty })
      g.textBaseline = 'middle'
      g.fillText(m.text, x, ty)
    }
  }

  /* ---- drawings */

  private prims(d: Drawing, p: Pane): Prim[] {
    const t = toolById.get(d.tool)
    if (!t) return []
    const P = this.proj(p)
    return t.prims(d, P, d.pts.map(q => ({ x: P.x(q.t), y: P.y(q.p) })))
  }
  private handles(d: Drawing): XY[] {
    const p = this.panes.find(q => q.id === d.pane)
    if (!p || d.tool === 'brush' || d.tool === 'highlighter') return []
    const P = this.proj(p)
    return d.pts.map(q => ({ x: P.x(q.t), y: P.y(q.p) }))
  }

  /* ---- overlay: crosshair, selection, live price */

  private paintOver(g: CanvasRenderingContext2D) {
    const { th, plotW } = this
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    g.clearRect(0, 0, this.W, this.H)
    if (!this.bars.length) return
    const act = this.draft ?? (this.selected ? this.drawings.find(d => d.id === this.selected) : null)
    if (act && !this.hideDrawings) {
      const p = this.panes.find(q => q.id === act.pane)
      if (p) {
        g.save(); g.beginPath(); g.rect(0, p.top, plotW, p.h); g.clip()
        paint(g, this.prims(act, p), FONT)
        if (!act.locked) for (const h of this.handles(act)) { g.beginPath(); g.arc(h.x, h.y, 4.5, 0, 7); g.fillStyle = th.bg; g.fill(); g.strokeStyle = th.accent; g.lineWidth = 1.5; g.stroke() }
        g.restore()
      }
    }
    const main = this.panes[0]
    for (const l of this.priceLines) {
      const pr = this.drag?.k === 'line' && this.drag.id === l.id ? this.drag.price : l.price, y = this.y(pr, main)
      if (y < main.top || y > main.top + main.h) continue
      g.strokeStyle = l.color; g.lineWidth = 1; g.setLineDash(l.dash ?? [5, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([])
      g.font = `11px ${FONT}`; const w = g.measureText(l.text).width + 12
      g.fillStyle = th.bg; g.strokeStyle = l.color; g.beginPath(); g.roundRect(plotW - w - 8, y - 9, w, 18, 3); g.fill(); g.stroke()
      g.fillStyle = l.color; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(l.text, plotW - w - 2, y + 0.5)
      this.tag(g, y, this.fmt(pr), l.color, '#fff')
    }
    // Live price
    const b = this.bars[this.bars.length - 1], ly = this.y(b.c, main), c = b.c >= b.o ? th.up : th.down
    if (ly > main.top && ly < main.top + main.h) {
      g.strokeStyle = alpha(c, 0.7); g.lineWidth = 1; g.setLineDash([1, 3]); g.beginPath(); g.moveTo(0, ly); g.lineTo(plotW, ly); g.stroke(); g.setLineDash([])
      let sub: string | undefined
      if (this.countdown && this.live && this.iv) { const s = Math.max(0, Math.floor((bucketEnd(b.t, this.iv) - Date.now()) / 1000)); if (s < 7 * 86400 && bucketEnd(b.t, this.iv) > Date.now()) sub = s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}` : `${p2(Math.floor(s / 60))}:${p2(s % 60)}` }
      this.tag(g, ly, this.mode === 'pct' ? `${((b.c / this.pctBase() - 1) * 100).toFixed(2)}%` : this.fmt(b.c), c, '#fff', sub)
    }
    // Crosshair
    const m = this.mouse
    if (m && m.x <= plotW && m.y < this.H - AXIS_H && !(this.drag?.k === 'pan' && this.drag.moved && !this.touchCross)) {
      const i = Math.round(this.ix(m.x)), x = Math.round(this.xi(i)) + 0.5, p = this.paneAt(m.y)
      let y = m.y
      if (this.magnet && p.id === 'main') y = this.snapY(i, y, p)
      g.strokeStyle = alpha(th.muted, 0.8); g.lineWidth = 1; g.setLineDash([4, 4])
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.H - AXIS_H); g.moveTo(0, Math.round(y) + 0.5); g.lineTo(plotW, Math.round(y) + 0.5); g.stroke(); g.setLineDash([])
      const v = this.price(y, p)
      this.tag(g, y, p.id === 'main' && this.mode === 'pct' ? `${((v / this.pctBase() - 1) * 100).toFixed(2)}%` : this.fmtPane(v, p), th.label, th.labelText)
      this.timeTag(g, x, this.timeAt(i))
      if (p.id === 'main') this.tellEvents(g, i, p, m.x, m.y)
      if (this.picking) { g.fillStyle = alpha(th.accent, 0.08); g.fillRect(x, 0, plotW - x, this.H - AXIS_H) }
    } else if (this.ghostCross !== null) {
      const x = Math.round(this.xi(Math.round(this.indexAt(this.ghostCross)))) + 0.5
      if (x > 0 && x < plotW) { g.strokeStyle = alpha(th.muted, 0.55); g.lineWidth = 1; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.H - AXIS_H); g.stroke(); g.setLineDash([]); this.timeTag(g, x, this.ghostCross) }
    }
  }
  private timeTag(g: CanvasRenderingContext2D, x: number, t: number) {
    const s = fmtTime(t, this.tz, this.iv?.ms ?? 6e4)
    g.font = `500 11px ${FONT}`
    const w = g.measureText(s).width + 14, X = clamp(x - w / 2, 2, this.plotW - w)
    g.fillStyle = this.th.label; g.beginPath(); g.roundRect(X, this.H - AXIS_H + 2, w, AXIS_H - 5, 2); g.fill()
    g.fillStyle = this.th.labelText; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(s, X + 7, this.H - AXIS_H / 2)
  }
  private snapY(i: number, y: number, p: Pane, tol = 40): number {
    const b = this.bars[i]
    if (!b) return y
    let best = y, d = tol
    for (const v of [b.o, b.h, b.l, b.c]) { const q = this.y(v, p); if (Math.abs(q - y) < d) { d = Math.abs(q - y); best = q } }
    return best
  }

  /* ------------------------------------------------------------ input */

  private pos(e: { clientX: number; clientY: number }): XY { const r = this.over.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  private pt(m: XY, p: Pane, free = false): Pt { const i = free ? this.ix(m.x) : Math.round(this.ix(m.x)); return { t: this.timeAt(i), p: this.price(this.magnet && p.id === 'main' && !free ? this.snapY(i, m.y, p) : m.y, p) } }
  private at(m: XY): string | null {
    if (this.hideDrawings) return null
    const p = this.paneAt(m.y)
    for (let k = this.drawings.length - 1; k >= 0; k--) { const d = this.drawings[k]; if (!d.hidden && d.pane === p.id && hit(this.prims(d, p), m, d.id === this.selected)) return d.id }
    return null
  }
  private sepAt(y: number) { for (let i = 1; i < this.panes.length; i++) if (Math.abs(y - this.panes[i].top) < 5) return i; return 0 }
  private lineAtY(m: XY) { return this.priceLines.find(l => l.drag && Math.abs(this.y(l.price) - m.y) < 6 && m.x < this.plotW) }

  private down = (e: PointerEvent) => {
    this.ev.focus?.()
    const m = this.pos(e)
    try { this.over.setPointerCapture(e.pointerId) } catch { /* synthetic events have no capture */ }
    this.ptrs.set(e.pointerId, m)
    if (e.button === 2) return
    if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()], mid = (a.x + b.x) / 2
      if (this.press) clearTimeout(this.press)
      this.drag = { k: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), bw: this.bw, mid, idx: this.ix(mid) }
      return
    }
    this.mouse = m
    if (this.picking && m.x < this.plotW) { this.ev.pick?.(this.timeAt(Math.round(this.ix(m.x)))); return }
    const sep = this.sepAt(m.y)
    if (sep && !this.tool) { this.drag = { k: 'split', y: m.y, i: sep, a: this.panes[sep - 1].h, b: this.panes[sep].h }; return }
    if (m.x > this.plotW) { const p = this.paneAt(m.y); this.drag = { k: 'yscale', y: m.y, min: p.min, max: p.max, pane: p }; return }
    if (m.y > this.H - AXIS_H) { this.drag = { k: 'xscale', x: m.x, bw: this.bw }; return }
    if (this.tool) { this.place(m); return }
    const sel = this.drawings.find(d => d.id === this.selected)
    if (sel && !sel.locked) { const tol = e.pointerType === 'touch' ? 18 : 9, n = this.handles(sel).findIndex(h => Math.hypot(h.x - m.x, h.y - m.y) < tol); if (n >= 0) { this.drag = { k: 'handle', d: sel, n }; return } }
    const pl = this.lineAtY(m)
    if (pl) { this.drag = { k: 'line', id: pl.id, price: pl.price }; return }
    const id = this.at(m)
    if (id !== this.selected) { this.selected = id; this.ev.select?.(id); this.draw(2) }
    if (id) {
      const d = this.drawings.find(q => q.id === id)!
      if (!d.locked) { this.drag = { k: 'body', d, orig: d.pts.map(q => ({ ...q })), x: m.x, y: m.y, moved: false }; return }
    }
    const p = this.paneAt(m.y)
    this.drag = { k: 'pan', x: m.x, y: m.y, right: this.right, min: p.min, max: p.max, pane: p, moved: false }
    if (e.pointerType === 'touch') this.press = setTimeout(() => { if (this.drag?.k === 'pan' && !this.drag.moved) { this.touchCross = true; this.hover(); this.draw(1) } }, 260)
  }

  private place(m: XY) {
    const t = toolById.get(this.tool!)!, p = this.paneAt(m.y)
    if (!this.draft) {
      const a = this.pt(m, p, t.n === -1), P = this.proj(p)
      const pts = t.seed ? t.seed(a, P) : t.n === 1 ? [a] : t.n === -1 ? [a] : [a, { ...a }]
      this.draft = { id: Math.random().toString(36).slice(2, 10), tool: t.id, pts, symbol: this.symbol, cell: this.cell, pane: p.id, style: { ...DEFAULT_STYLE, ...t.style, ...this.toolStyle } }
      if (t.n === 1) { this.finish(); return }
      this.drag = { k: 'place', sx: m.x, sy: m.y }
    } else {
      const q = this.panes.find(x => x.id === this.draft!.pane) ?? p, last = this.draft.pts.length - 1
      this.draft.pts[last] = this.pt(m, q)
      if (t.n > 0 && this.draft.pts.length >= t.n) { this.finish(); return }
      this.draft.pts.push({ ...this.draft.pts[last] })
      this.drag = null
    }
    this.draw(1)
  }
  private finish() {
    const d = this.draft
    this.draft = null
    this.drag = null
    if (!d) return
    this.tool = null
    this.selected = d.id
    this.drawings = [...this.drawings, d]
    this.ev.drawn?.(d)
    this.ev.select?.(d.id)
    this.ev.toolDone?.()
    if (d.tool === 'text' || d.tool === 'callout') this.ev.editText?.(d)
    this.draw(2)
  }
  /** Escape: drop the drawing being placed, or finish an open path. */
  cancel() {
    if (this.draft?.tool === 'path' && this.draft.pts.length > 2) { this.draft.pts.pop(); this.finish(); return }
    this.draft = null; this.tool = null; this.drag = null
    this.ev.toolDone?.()
    this.draw(2)
  }

  private move = (e: PointerEvent) => {
    const m = this.pos(e)
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, m)
    const d = this.drag
    if (d?.k === 'pinch') {
      const [a, b] = [...this.ptrs.values()]
      if (!b) return
      this.bw = clamp((d.bw * Math.hypot(a.x - b.x, a.y - b.y)) / (d.dist || 1), Math.min(MIN_BW, d.bw), MAX_BW)
      this.right = d.idx + (this.plotW - (a.x + b.x) / 2) / this.bw
      this.draw(2)
      return
    }
    this.mouse = m
    if (!d) {
      if (this.draft) {
        const p = this.panes.find(x => x.id === this.draft!.pane)!
        this.draft.pts[this.draft.pts.length - 1] = this.constrain(this.pt(m, p), e.shiftKey, p)
      } else if (!this.tool) {
        const id = this.at(m), sel = this.selected && this.drawings.find(q => q.id === this.selected)
        const onH = sel && !sel.locked && this.handles(sel).some(h => Math.hypot(h.x - m.x, h.y - m.y) < 9)
        this.over.style.cursor = this.sepAt(m.y) ? 'row-resize' : m.x > this.plotW ? 'ns-resize' : m.y > this.H - AXIS_H ? 'ew-resize' : onH ? 'grab' : this.lineAtY(m) ? 'ns-resize' : id ? 'pointer' : 'crosshair'
        this.hoverId = id
      } else this.over.style.cursor = 'crosshair'
      this.hover()
      this.draw(1)
      return
    }
    switch (d.k) {
      case 'pan': {
        const dx = m.x - d.x, dy = m.y - d.y
        if (this.touchCross) { this.hover(); this.draw(1); return }
        if (!d.moved && Math.hypot(dx, dy) < 4) return
        d.moved = true
        if (this.press) { clearTimeout(this.press); this.press = null }
        this.over.style.cursor = 'grabbing'
        this.right = d.right - dx / this.bw
        if (!d.pane.auto) { const A = this.tf(d.min, d.pane), B = this.tf(d.max, d.pane), s = ((B - A) * dy * (this.invert && d.pane.id === 'main' ? -1 : 1)) / d.pane.h; d.pane.min = this.inv(A + s, d.pane); d.pane.max = this.inv(B + s, d.pane) }
        this.draw(2)
        break
      }
      case 'yscale': {
        const k = Math.exp((m.y - d.y) / 160), A = this.tf(d.min, d.pane), B = this.tf(d.max, d.pane), c = (A + B) / 2
        d.pane.auto = false
        if (d.pane.id === 'main') this.ev.scaleAuto?.(false)
        d.pane.min = this.inv(c - ((c - A) * k), d.pane); d.pane.max = this.inv(c + ((B - c) * k), d.pane)
        this.draw(2)
        break
      }
      case 'xscale': this.zoomTo(d.bw * Math.exp((m.x - d.x) / 200), this.plotW); break
      case 'split': {
        const dy = clamp(m.y - d.y, 40 - d.a, d.b - 40), tot = this.panes.reduce((s, p) => s + p.weight, 0), H = this.H - AXIS_H
        this.panes[d.i - 1].weight = ((d.a + dy) / H) * tot; this.panes[d.i].weight = ((d.b - dy) / H) * tot
        this.layout(); this.draw(2)
        break
      }
      case 'place': {
        if (!this.draft) return
        const p = this.panes.find(x => x.id === this.draft!.pane)!
        if (toolById.get(this.draft.tool)!.n === -1) this.draft.pts.push(this.pt(m, p, true))
        else this.draft.pts[this.draft.pts.length - 1] = this.constrain(this.pt(m, p), e.shiftKey, p)
        this.hover()
        this.draw(1)
        break
      }
      case 'handle': {
        const p = this.panes.find(x => x.id === d.d.pane)!, t = toolById.get(d.d.tool)!
        let to = this.pt(m, p)
        if (e.shiftKey && d.d.pts.length === 2) to = this.constrain(to, true, p, d.d.pts[1 - d.n])
        d.d.pts = t.drag ? t.drag(d.d.pts, d.n, to) : d.d.pts.map((q, k) => (k === d.n ? to : q))
        this.hover(); this.draw(1)
        break
      }
      case 'body': {
        const p = this.panes.find(x => x.id === d.d.pane)!, di = Math.round((m.x - d.x) / this.bw), dy = m.y - d.y
        if (!d.moved && Math.hypot(m.x - d.x, dy) < 3) return
        d.moved = true
        d.d.pts = d.orig.map(q => ({ t: this.timeAt(this.indexAt(q.t) + di), p: this.price(this.y(q.p, p) + dy, p) }))
        this.draw(1)
        break
      }
      case 'line': d.price = this.price(m.y); this.draw(1); break
    }
  }
  /** With Shift held, snap the segment to multiples of 45°. */
  private constrain(q: Pt, on: boolean, p: Pane, from?: Pt): Pt {
    const a = from ?? (this.draft && this.draft.pts.length > 1 ? this.draft.pts[this.draft.pts.length - 2] : null)
    if (!on || !a) return q
    const ax = this.xi(this.indexAt(a.t)), ay = this.y(a.p, p), x = this.xi(this.indexAt(q.t)), y = this.y(q.p, p), g = Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * (Math.PI / 4), L = Math.hypot(x - ax, y - ay)
    return { t: this.timeAt(Math.round(this.ix(ax + L * Math.cos(g)))), p: this.price(ay + (Math.abs(Math.sin(g)) < 1e-9 ? 0 : L * Math.sin(g)), p) }
  }
  private up = (e: PointerEvent) => {
    const m = this.pos(e), d = this.drag
    this.ptrs.delete(e.pointerId)
    if (this.press) { clearTimeout(this.press); this.press = null }
    if (this.touchCross) { this.touchCross = false; this.mouse = null; this.ev.hover?.(null); this.drag = null; this.draw(1); return }
    if (!d) return
    if (d.k === 'place' && this.draft) {
      const t = toolById.get(this.draft.tool)!
      if (t.n === -1) { if (this.draft.pts.length > 2) this.finish(); else { this.draft = null; this.drag = null } return }
      this.drag = null
      // Press-drag-release finishes a two-point tool; a click leaves it following the pointer.
      if (Math.hypot(m.x - d.sx, m.y - d.sy) > 6) { if (t.n === 2) this.finish(); else this.draft.pts.push({ ...this.draft.pts[this.draft.pts.length - 1] }) }
      return
    }
    this.drag = null
    if (d.k === 'handle' || (d.k === 'body' && d.moved)) { this.ev.edited?.({ ...d.d, pts: d.d.pts.map(q => ({ ...q })) }); this.draw(2) }
    if (d.k === 'line') this.ev.lineMoved?.(d.id, d.price)
    if (d.k === 'split') this.ev.weights?.(Object.fromEntries(this.panes.map(p => [p.id, p.weight])))
    if (e.pointerType === 'touch') { this.mouse = null; this.ev.hover?.(null) }
    this.over.style.cursor = 'crosshair'
    this.draw(1)
  }
  private leave = () => { if (this.drag) return; this.mouse = null; this.ev.hover?.(null); this.draw(1) }
  private hover() {
    const m = this.mouse
    if (!m || !this.ev.hover) return
    const i = clamp(Math.round(this.ix(m.x)), 0, this.bars.length + 5000), p = this.paneAt(m.y)
    this.ev.hover({ i, t: this.timeAt(i), price: this.price(m.y, p), pane: p.id, x: m.x, y: m.y, inside: m.x <= this.plotW })
  }
  private zoomTo(bw: number, x: number) {
    const i = this.ix(x)
    this.bw = clamp(bw, Math.min(MIN_BW, this.bw), MAX_BW)
    this.right = i + (this.plotW - x) / this.bw
    this.draw(2)
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault()
    const m = this.pos(e), k = e.deltaMode === 1 ? 20 : 1
    if (m.x > this.plotW) { const p = this.paneAt(m.y), f = Math.exp((e.deltaY * k) / 600), A = this.tf(p.min, p), B = this.tf(p.max, p), c = (A + B) / 2; p.auto = false; if (p.id === 'main') this.ev.scaleAuto?.(false); p.min = this.inv(c - (c - A) * f, p); p.max = this.inv(c + (B - c) * f, p); this.draw(2); return }
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) { this.right += ((e.deltaX || e.deltaY) * k) / this.bw; this.draw(2); return }
    // Zoom at the live edge keeps the latest bar in place; elsewhere it follows the pointer.
    const edge = this.right >= this.bars.length - 1 && !e.ctrlKey
    this.zoomTo(this.bw * Math.exp((-e.deltaY * k) / (e.ctrlKey ? 120 : 500)), edge ? this.xi(this.bars.length - 1) : m.x)
  }
  private dbl = (e: MouseEvent) => {
    const m = this.pos(e)
    if (this.draft && toolById.get(this.draft.tool)!.n === 0) { this.draft.pts.splice(-2); if (this.draft.pts.length > 1) this.finish(); return }
    if (m.x > this.plotW) { const p = this.paneAt(m.y); p.auto = true; if (p.id === 'main') this.ev.scaleAuto?.(true); this.draw(2); return }
    if (m.y > this.H - AXIS_H) { this.reset(); return }
    const id = this.at(m), d = id && this.drawings.find(q => q.id === id)
    if (d) this.ev.editText?.(d)
  }
  private ctx = (e: MouseEvent) => {
    e.preventDefault()
    const m = this.pos(e)
    if (this.draft) { this.cancel(); return }
    const id = this.at(m)
    if (id) { this.selected = id; this.ev.select?.(id); this.draw(2) }
    this.ev.context?.(e.clientX, e.clientY, this.price(m.y), id)
  }

  /* ------------------------------------------------------------ commands */

  scroll(bars: number) { this.right += bars; this.draw(2) }
  zoom(f: number) { this.zoomTo(this.bw * f, this.right >= this.bars.length - 1 ? this.xi(this.bars.length - 1) : this.plotW / 2) }
  setAuto(on: boolean) { this.panes[0].auto = on; this.ev.scaleAuto?.(on); this.draw(2) }
  /** Put a time range on screen. */
  /** `all`: everything between has to be on screen, however thin the bars get. */
  show(t1: number, t2: number, all = false) { const a = this.indexAt(t1), b = this.indexAt(t2); this.bw = clamp(this.plotW / Math.max(5, b - a), all ? 0.01 : MIN_BW, MAX_BW); this.right = b; for (const p of this.panes) p.auto = true; this.draw(2) }
  goto(t: number) { this.right = this.indexAt(t) + this.plotW / this.bw / 2; this.draw(2) }
  get range(): [number, number] { return [this.timeAt(Math.max(0, this.ix(0))), this.timeAt(this.right)] }
  get hovered() { return this.hoverId }
  get atEdge() { return this.right >= this.bars.length - 1 }
  setGhost(t: number | null) { if (t !== this.ghostCross) { this.ghostCross = t; this.draw(1) } }
  /** Flattened picture at device resolution. */
  snapshot(): HTMLCanvasElement {
    const m = this.mouse
    this.mouse = null
    this.dirty = 2
    this.render()
    const c = document.createElement('canvas')
    c.width = this.base.width; c.height = this.base.height
    const g = c.getContext('2d')!
    g.drawImage(this.base, 0, 0); g.drawImage(this.over, 0, 0)
    this.mouse = m
    return c
  }
}
const alpha2 = (c: string, a: number) => (c[0] === '#' ? alpha(c, a) : c.startsWith('rgb(') ? c.replace('rgb(', 'rgba(').replace(')', `,${a})`) : c.replace(/,[\d.]+\)$/, `,${a})`))
