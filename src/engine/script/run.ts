/**
 * Runs a parsed script bar by bar, compiling the tree to closures first.
 * User functions are compiled once per call site, which gives each call its own history,
 * exactly as in Pine.
 */
import * as T from '../ta'
import { aggregate, bucketStart, parseInterval } from '../intervals'
import { Broker, DEFAULT_SETTINGS, type BacktestResult, type BacktestSettings } from '../backtest'
import { buyVol } from '../profile'
import type { Arr, Bar, Fill, IndicatorOutput, Marker, ParamDef, Params, PlotData, PlotDef, PlotType, Seg, Signal, TableCell, ZoneBox } from '../types'
import { NAMESPACES, parse, ScriptError, type Node } from './parser'

type V = any
type Fn = () => V
const isNa = (x: V) => x === null || x === undefined || (typeof x === 'number' && Number.isNaN(x))
const truthy = (x: V) => x === true || (typeof x === 'number' && x !== 0 && !Number.isNaN(x))

/** Lookup tables have no prototype, so a script can never resolve a name such as `constructor`. */
const dict = <T>(o: Record<string, T> = {}): Record<string, T> => Object.assign(Object.create(null), o)
const COLORS: Record<string, string> = dict({ aqua: '#00bcd4', black: '#363a45', blue: '#2962ff', fuchsia: '#e040fb', gray: '#787b86', green: '#4caf50', lime: '#00e676', maroon: '#880e4f', navy: '#311b92', olive: '#808000', orange: '#ff9800', purple: '#9c27b0', red: '#ff5252', silver: '#b2b5be', teal: '#00897b', white: '#ffffff', yellow: '#ffeb3b' })
function withTransp(c: V, tr: number): V {
  if (isNa(c)) return NaN
  const m = /^#(..)(..)(..)/.exec(c)
  const rgb = m ? [m[1], m[2], m[3]].map(x => parseInt(x, 16)) : (/[\d.]+/g[Symbol.match](c) ?? ['128', '128', '128']).slice(0, 3).map(Number)
  return `rgba(${rgb.join(',')},${+Math.max(0, Math.min(1, 1 - (isNa(tr) ? 0 : tr) / 100)).toFixed(3)})`
}

export interface ScriptResult {
  title: string
  overlay: boolean
  kind: 'indicator' | 'strategy'
  params: ParamDef[]
  plots: PlotDef[]
  out: IndicatorOutput
  backtest?: BacktestResult
  ms: number
}
export interface RunOpts {
  params?: Params
  ms: number
  symbol?: string
  interval?: string
  up?: string
  down?: string
  settings?: Partial<BacktestSettings>
  /** The bar from which on a strategy trades. */
  start?: number
  /** Stop after this many milliseconds. */
  budget?: number
}

interface Slot { cur: V; hist: V[] | null; persist: boolean; started: boolean }
interface Scope { vars: Map<string, Slot | { alias: Node }>; funcs: Map<string, Extract<Node, { t: 'func' }>>; parent: Scope | null }
class Brk { constructor(public k: 'break' | 'continue') {} }

/** Window of past values belonging to one call site. */
class Hist {
  a: number[] = []
  push(x: number) { this.a.push(x) }
  back(k: number) { return this.a[this.a.length - 1 - k] }
  full(len: number) { return this.a.length >= len }
}
type Builtin = { args: string[]; make: (r: Runner, line: number, key: string) => (...a: V[]) => V }

export function runScript(source: string, bars: Bar[], o: RunOpts): ScriptResult {
  return new Runner(parse(source), bars, o).run()
}

class Runner {
  i = 0
  n: number
  slots: Slot[] = []
  params: ParamDef[] = []
  plots: (PlotDef & { v: Arr; colors: (string | null)[] | null })[] = []
  hlines: { v: number; color?: string; dash?: number[] }[] = []
  fills: Fill[] = []
  markers: Marker[] = []
  bg: (string | null)[] | null = null
  barColors: (string | null)[] | null = null
  signals: Signal[] = []
  lines: V[] = []
  labels: V[] = []
  boxes: V[] = []
  table: TableCell[][] | null = null
  title = 'Script'
  overlay = false
  kind: 'indicator' | 'strategy' = 'indicator'
  broker: Broker | null = null
  settings: BacktestSettings = { ...DEFAULT_SETTINGS, commission: 0, slippage: 0 }
  deadline = Infinity
  steps = 0
  col: Record<string, Arr>
  /** When set, record the value of one request.security expression instead of plotting. */
  record: { key: string; v: V[] } | null = null
  depth = 0

  constructor(public prog: Node[], public bars: Bar[], public o: RunOpts) {
    this.n = bars.length
    this.deadline = Date.now() + (o.budget ?? 4000)
    const f = (g: (b: Bar) => number) => T.from(bars, g)
    this.col = dict({ open: f(b => b.o), high: f(b => b.h), low: f(b => b.l), close: f(b => b.c), volume: f(b => b.v), time: f(b => b.t), hl2: f(b => (b.h + b.l) / 2), hlc3: f(b => (b.h + b.l + b.c) / 3), ohlc4: f(b => (b.o + b.h + b.l + b.c) / 4), hlcc4: f(b => (b.h + b.l + 2 * b.c) / 4), buy_volume: f(buyVol) })
  }

  run(): ScriptResult {
    const root: Scope = { vars: new Map(), funcs: new Map(), parent: null }
    const body = this.block(this.prog, root, '')
    // A first pass over the declaration decides whether a broker is needed before bar 0.
    const decl = this.prog.find(s => s.t === 'call' && ['strategy', 'indicator', 'study'].includes(s.fn))
    if (!decl && !this.record) throw new ScriptError('Start the script with indicator("My script") or strategy("My strategy")', 1)
    if (decl?.t === 'call' && decl.fn === 'strategy') { this.kind = 'strategy'; this.declare(decl, root) }
    const t0 = Date.now()
    if (this.kind === 'strategy') this.broker = new Broker(this.bars, this.settings, this.o.start)
    for (this.i = 0; this.i < this.n; this.i++) {
      this.broker?.step(this.i)
      body()
      for (const s of this.slots) if (s.hist) s.hist[this.i] = s.cur
      if (Date.now() > this.deadline) throw new ScriptError('The script took too long and was stopped. Look for a long loop.', 1)
    }
    const segs: Seg[] = this.lines.filter(l => !l.gone && !isNa(l.y1) && !isNa(l.y2)).slice(-500).map(l => ({ i1: l.x1, p1: l.y1, i2: l.x2, p2: l.y2, color: l.color, width: l.width, dash: l.style === 'style_dashed' ? [5, 4] : l.style === 'style_dotted' ? [2, 3] : undefined, extend: l.extend === 'right' || l.extend === 'left' || l.extend === 'both' ? l.extend : undefined }))
    const boxes: ZoneBox[] = this.boxes.filter(b => !b.gone).slice(-500).map(b => ({ i1: b.left, p1: b.top, i2: b.right, p2: b.bottom, fill: b.bgcolor, stroke: b.border_color, text: b.text }))
    const markers = [...this.markers, ...this.labels.filter(l => !l.gone && !isNa(l.y)).slice(-500).map((l): Marker => ({ i: l.x, pos: 'at', price: l.y, shape: 'label', color: l.color, text: String(l.text) }))]
    if (this.broker) for (const t of this.broker.trades) {
      markers.push({ i: t.i1, pos: t.dir === 1 ? 'below' : 'above', shape: t.dir === 1 ? 'up' : 'down', color: t.dir === 1 ? this.o.up ?? '#26a69a' : this.o.down ?? '#ef5350', text: t.dir === 1 ? 'Long' : 'Short' })
    }
    return {
      title: this.title, overlay: this.overlay, kind: this.kind, params: this.params, ms: Date.now() - t0,
      plots: this.plots.map(({ v: _v, colors: _c, ...d }) => d),
      out: { plots: this.plots.map((p): PlotData => ({ k: p.k, v: p.v, colors: p.colors ?? undefined })), hlines: this.hlines, fills: this.fills, markers, segs, boxes, bg: this.bg ?? undefined, barColors: this.barColors ?? undefined, signals: this.signals, table: this.table ?? undefined },
      backtest: this.broker?.finish(this.o.ms),
    }
  }

  private declare(c: Extract<Node, { t: 'call' }>, root: Scope) {
    const names = ['title', 'shorttitle', 'overlay']
    const v: Record<string, V> = dict()
    c.args.forEach((a, k) => { v[a.name ?? names[k] ?? `_${k}`] = this.expr(a.v, root, '')() })
    if (v.title) this.title = String(v.title)
    this.overlay = truthy(v.overlay)
    if (v.initial_capital > 0) this.settings.capital = v.initial_capital
    if (v.default_qty_value > 0) { this.settings.size = v.default_qty_value; this.settings.sizeMode = v.default_qty_type === 'percent_of_equity' ? 'percent' : v.default_qty_type === 'cash' ? 'cash' : 'units' }
    if (v.commission_value >= 0) this.settings.commission = v.commission_value
    if (v.pyramiding >= 0) this.settings.pyramiding = Math.max(1, v.pyramiding)
    Object.assign(this.settings, this.o.settings)
  }

  /* ---------------------------------------------------------- compile */

  private slot(persist = false): Slot { const s: Slot = { cur: NaN, hist: null, persist, started: false }; this.slots.push(s); return s }
  private find(sc: Scope | null, name: string) { for (let s = sc; s; s = s.parent) { const v = s.vars.get(name); if (v) return v } return null }
  private findFn(sc: Scope | null, name: string) { for (let s = sc; s; s = s.parent) { const v = s.funcs.get(name); if (v) return { f: v, sc: s } } return null }

  /** Value of a block is the value of its last statement. */
  private block(ss: Node[], sc: Scope, key: string): Fn {
    for (const s of ss) if (s.t === 'func') sc.funcs.set(s.name, s)
    const fs = ss.filter(s => s.t !== 'func').map(s => this.stmt(s, sc, key))
    const m = fs.length
    if (m === 1) return fs[0]
    return () => { let v: V = NaN; for (let k = 0; k < m; k++) v = fs[k](); return v }
  }
  private child(sc: Scope): Scope { return { vars: new Map(), funcs: new Map(), parent: sc } }
  private tick(line: number) { if ((++this.steps & 63) === 0 && Date.now() > this.deadline) throw new ScriptError('The script took too long and was stopped. Look for a long loop.', line) }

  private stmt(s: Node, sc: Scope, key: string): Fn {
    switch (s.t) {
      case 'decl': {
        const v = this.expr(s.v, sc, key)
        const slot = this.slot(s.persist)
        sc.vars.set(s.name, slot)
        if (s.persist) return () => { if (!slot.started) { slot.cur = v(); slot.started = true } return slot.cur }
        return () => (slot.cur = v())
      }
      case 'destruct': {
        const v = this.expr(s.v, sc, key)
        const slots = s.names.map(n => { const q = this.slot(); sc.vars.set(n, q); return q })
        return () => { const r = v(); if (!Array.isArray(r)) throw new ScriptError('The right side does not return several values', s.line); slots.forEach((q, k) => (q.cur = r[k] ?? NaN)); return r }
      }
      case 'assign': {
        const t = this.find(sc, s.name)
        if (!t || 'alias' in t) throw new ScriptError(`"${s.name}" is not defined yet. Declare it with "=" first.`, s.line)
        const v = this.expr(s.v, sc, key)
        if (s.op === ':=') return () => (t.cur = v())
        const op = this.binop(s.op[0])
        return () => (t.cur = op(t.cur, v()))
      }
      case 'break': case 'continue': { const b = new Brk(s.t); return () => { throw b } }
      default: return this.expr(s, sc, key)
    }
  }

  private loop(body: Fn, line: number): () => boolean {
    return () => {
      this.tick(line)
      try { body() } catch (e) { if (e instanceof Brk) return e.k === 'break'; throw e }
      return false
    }
  }

  private binop(op: string): (a: V, b: V) => V {
    switch (op) {
      case '+': return (a, b) => { if (typeof a !== 'string' && typeof b !== 'string') return a + b; const t = String(a) + String(b); if (t.length > 1e5) throw new Error('Text is too long'); return t }
      case '-': return (a, b) => a - b
      case '*': return (a, b) => a * b
      case '/': return (a, b) => (b === 0 ? NaN : a / b)
      case '%': return (a, b) => a % b
      case '<': return (a, b) => a < b
      case '>': return (a, b) => a > b
      case '<=': return (a, b) => a <= b
      case '>=': return (a, b) => a >= b
      case '==': return (a, b) => a === b
      case '!=': return (a, b) => !isNa(a) && !isNa(b) && a !== b
    }
    throw new Error(op)
  }

  private expr(s: Node, sc: Scope, key: string): Fn {
    switch (s.t) {
      case 'num': case 'str': case 'bool': case 'color': { const v = s.v; return () => v }
      case 'na': return () => NaN
      case 'id': return this.ident(s.name, sc, s.line)
      case 'member': return this.member(s.path, s.line)
      case 'tuple': { const f = s.items.map(x => this.expr(x, sc, key)); return () => f.map(g => g()) }
      case 'un': {
        const a = this.expr(s.a, sc, key)
        return s.op === 'not' ? () => !truthy(a()) : s.op === '-' ? () => -a() : a
      }
      case 'bin': {
        const a = this.expr(s.a, sc, key), b = this.expr(s.b, sc, key)
        // Both sides always run, so that history inside them stays continuous.
        if (s.op === 'and') return () => { const x = truthy(a()), y = truthy(b()); return x && y }
        if (s.op === 'or') return () => { const x = truthy(a()), y = truthy(b()); return x || y }
        const f = this.binop(s.op)
        return () => f(a(), b())
      }
      case 'tern': { const c = this.expr(s.c, sc, key), a = this.expr(s.a, sc, key), b = this.expr(s.b, sc, key); return () => { const k = truthy(c()), x = a(), y = b(); return k ? x : y } }
      case 'idx': return this.index(s, sc, key)
      case 'if': {
        const c = this.expr(s.c, sc, key), a = this.block(s.a, this.child(sc), key), b = s.b && this.block(s.b, this.child(sc), key)
        return () => (truthy(c()) ? a() : b ? b() : NaN)
      }
      case 'switch': {
        const on = s.on && this.expr(s.on, sc, key)
        const cs = s.cases.map(k => ({ w: k.when && this.expr(k.when, sc, key), b: this.block(k.body, this.child(sc), key) }))
        return () => { const v = on?.(); for (const k of cs) if (!k.w || (on ? k.w() === v : truthy(k.w()))) return k.b(); return NaN }
      }
      case 'for': {
        const from = this.expr(s.from, sc, key), to = this.expr(s.to, sc, key), by = s.by && this.expr(s.by, sc, key)
        const c = this.child(sc), v = this.slot()
        c.vars.set(s.v, v)
        const go = this.loop(this.block(s.body, c, key), s.line)
        return () => { const a = from(), z = to(), st = Math.abs(by?.() ?? 1) || 1; if (isNa(a) || isNa(z)) return NaN; if (a <= z) { for (let k = a; k <= z; k += st) { v.cur = k; if (go()) break } } else for (let k = a; k >= z; k -= st) { v.cur = k; if (go()) break } return NaN }
      }
      case 'forin': {
        const of = this.expr(s.of, sc, key), c = this.child(sc), v = this.slot(), ix = s.i ? this.slot() : null
        c.vars.set(s.v, v)
        if (s.i && ix) c.vars.set(s.i, ix)
        const go = this.loop(this.block(s.body, c, key), s.line)
        return () => { const a = of(); if (!Array.isArray(a)) throw new ScriptError('"for … in" needs an array', s.line); for (let k = 0; k < a.length; k++) { v.cur = a[k]; if (ix) ix.cur = k; if (go()) break } return NaN }
      }
      case 'while': { const c = this.expr(s.c, sc, key), go = this.loop(this.block(s.body, this.child(sc), key), s.line); return () => { while (truthy(c())) if (go()) break; return NaN } }
      case 'call': return this.call(s, sc, key)
      case 'func': return () => NaN
      default: throw new ScriptError('This cannot be used as a value', s.line)
    }
  }

  private ident(name: string, sc: Scope, line: number): Fn {
    const v = this.find(sc, name)
    if (v && !('alias' in v)) return () => v.cur
    const c = this.col[name]
    if (c) return () => c[this.i]
    const d = () => new Date(this.col.time[this.i])
    switch (name) {
      case 'bar_index': case 'n': return () => this.i
      case 'last_bar_index': return () => this.n - 1
      case 'time_close': return () => this.col.time[this.i] + this.o.ms
      case 'timenow': return () => Date.now()
      case 'year': return () => d().getUTCFullYear()
      case 'month': return () => d().getUTCMonth() + 1
      case 'dayofmonth': return () => d().getUTCDate()
      case 'dayofweek': return () => d().getUTCDay() + 1
      case 'hour': return () => d().getUTCHours()
      case 'minute': return () => d().getUTCMinutes()
      case 'second': return () => d().getUTCSeconds()
      case 'tr': return () => this.tr(this.i)
    }
    if (COLORS[name]) { const k = COLORS[name]; return () => k }
    throw new ScriptError(`"${name}" is not defined`, line)
  }
  tr(i: number) { const { high: h, low: l, close: c } = this.col; return i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i] }

  private member(path: string[], line: number): Fn {
    const [ns, k] = path
    const lastI = () => this.i === this.n - 1
    if (ns === 'color') { const c = COLORS[k]; if (!c) throw new ScriptError(`Unknown colour color.${k}`, line); return () => c }
    if (ns === 'math') { const c = dict<number>({ pi: Math.PI, e: Math.E, phi: 1.618033988749895, rphi: 0.618033988749895 })[k]; if (c !== undefined) return () => c }
    if (ns === 'ta') {
      if (k === 'tr') return () => this.tr(this.i)
      if (k === 'vwap') { const f = BUILTINS['ta.vwap'].make(this, line, ''); return () => f(this.col.hlc3[this.i]) }
      if (k === 'obv') { let s = 0; return () => (s += this.i ? Math.sign(this.col.close[this.i] - this.col.close[this.i - 1]) * this.col.volume[this.i] : 0) }
    }
    if (ns === 'barstate') {
      const m: Record<string, Fn> = { __proto__: null as never, islast: lastI, isfirst: () => this.i === 0, isconfirmed: () => !lastI(), isrealtime: lastI, ishistory: () => !lastI(), isnew: () => true, islastconfirmedhistory: () => this.i === this.n - 2 }
      if (m[k]) return m[k]
    }
    if (ns === 'syminfo') {
      const s = this.o.symbol ?? '', t = s.includes(':') ? s.split(':')[1] : s
      const m: Record<string, V> = { __proto__: null, tickerid: s, ticker: t, root: t, prefix: s.split(':')[0], mintick: this.mintick(), description: t, currency: '', basecurrency: '', type: '', timezone: 'UTC', pointvalue: 1, session: 'regular' }
      if (k in m) return () => m[k]
    }
    if (ns === 'timeframe') {
      const iv = parseInterval(this.o.interval ?? '') , u = iv?.unit
      const m: Record<string, V> = { __proto__: null, period: this.o.interval ?? '', multiplier: iv?.n ?? 1, isintraday: u === 's' || u === 'm' || u === 'h', isdaily: u === 'D', isweekly: u === 'W', ismonthly: u === 'M', isseconds: u === 's', isminutes: u === 'm' || u === 'h', isdwm: u === 'D' || u === 'W' || u === 'M' }
      if (k in m) return () => m[k]
    }
    if (ns === 'strategy') {
      if (k === 'long') return () => 1
      if (k === 'short') return () => -1
      const b = () => this.broker
      const m: Record<string, Fn> = { __proto__: null as never,
        position_size: () => b()?.pos ?? 0, position_avg_price: () => (b()?.pos ? b()!.avg : NaN), equity: () => b()?.equity[this.i] ?? NaN, initial_capital: () => this.settings.capital,
        openprofit: () => (b() ? b()!.pos * (this.col.close[this.i] - b()!.avg) : 0), netprofit: () => b()?.trades.reduce((s, t) => s + t.pnl, 0) ?? 0, closedtrades: () => b()?.trades.length ?? 0, opentrades: () => b()?.entries ?? 0,
        wintrades: () => b()?.trades.filter(t => t.pnl > 0).length ?? 0, losstrades: () => b()?.trades.filter(t => t.pnl <= 0).length ?? 0,
      }
      if (m[k]) return m[k]
    }
    // Remaining namespaces are enumerations such as plot.style_line or location.belowbar
    const e = path[path.length - 1]
    if (ns === 'dayofweek') { const d = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(k); if (d >= 0) return () => d + 1 }
    if (['ta', 'math', 'str', 'syminfo', 'timeframe', 'barstate', 'request', 'array'].includes(ns)) throw new ScriptError(`${path.join('.')} is not supported`, line)
    return () => e
  }
  private mintickCache = 0
  mintick() {
    if (this.mintickCache) return this.mintickCache
    let d = 0
    for (const b of this.bars.slice(-50)) { const m = /\.(\d+)/.exec(String(b.c)); if (m) d = Math.max(d, Math.min(8, m[1].length)) }
    return (this.mintickCache = 10 ** -d)
  }

  private index(s: Extract<Node, { t: 'idx' }>, sc: Scope, key: string): Fn {
    const k = this.expr(s.i, sc, key)
    const off = () => { const v = k(); if (v < 0) throw new ScriptError('History offsets cannot be negative', s.line); return isNa(v) ? NaN : Math.floor(v) }
    if (s.a.t === 'id') {
      const v = this.find(sc, s.a.name)
      if (v && !('alias' in v)) {
        v.hist ??= []
        return () => { const o = off(); return o === 0 ? v.cur : (v.hist![this.i - o] ?? NaN) }
      }
      const c = this.col[s.a.name]
      if (c) return () => { const o = off(); return this.i - o >= 0 ? c[this.i - o] : NaN }
    }
    const a = this.expr(s.a, sc, key)
    const buf: V[] = []
    return () => { buf[this.i] = a(); return buf[this.i - off()] ?? NaN }
  }

  private call(s: Extract<Node, { t: 'call' }>, sc: Scope, key: string): Fn {
    const site = `${key}/${s.id}`
    let name = s.fn
    let args = s.args
    if (s.self) {
      // value.method(...) works for arrays and drawings
      const pre = ['push', 'get', 'set', 'size', 'pop', 'shift', 'unshift', 'clear', 'sum', 'avg', 'max', 'min', 'includes', 'indexof', 'sort', 'reverse', 'median', 'stdev', 'remove', 'insert', 'first', 'last', 'slice', 'join', 'fill'].includes(name) ? 'array' : name === 'delete' ? 'line' : null
      if (pre) name = `${pre}.${name}`
      else if (/^set_/.test(name)) name = `line.${name}`
      else throw new ScriptError(`Unknown method .${name}()`, s.line)
      args = [{ v: s.self }, ...args]
    }
    const user = s.self ? null : this.findFn(sc, name)
    if (user) {
      if (Date.now() > this.deadline) throw new ScriptError('The script is too large. Its functions call each other too many times.', s.line)
      if (++this.depth > 60) throw new ScriptError(`${name}() calls itself. Recursion is not supported.`, s.line)
      const inner = this.child(user.sc)
      const ps = user.f.params.map((q, k) => {
        const a = args.find(x => x.name === q.name)?.v ?? (args[k] && !args[k].name ? args[k].v : undefined)
        if (!a && !q.def) throw new ScriptError(`${name}() is missing "${q.name}"`, s.line)
        const v = this.expr((a ?? q.def)!, a ? sc : user.sc, a ? key : site)
        const slot = this.slot()
        inner.vars.set(q.name, slot)
        return { v, slot }
      })
      const body = this.block(user.f.body, inner, site)
      this.depth--
      return () => { const vs = ps.map(p => p.v()); for (let k = 0; k < ps.length; k++) ps[k].slot.cur = vs[k]; return body() }
    }
    if (name === 'request.security' || name === 'security') return this.security(s, args, sc, key, site)
    if (name === 'input' || name.startsWith('input.')) return this.input(name, s, args, sc, key)

    const b = BUILTINS[name] ?? BUILTINS[`ta.${name}`] ?? BUILTINS[`math.${name}`] ?? BUILTINS[`str.${name}`]
    if (!b) {
      const ns = name.split('.')[0]
      throw new ScriptError(NAMESPACES.has(ns) || name.includes('.') ? `${name}() is not supported` : `Unknown function ${name}()`, s.line)
    }
    const fs: (Fn | undefined)[] = []
    args.forEach((a, k) => {
      const at = a.name ? b.args.indexOf(a.name) : k
      // Ignore cosmetic options we do not model rather than rejecting the whole script.
      const f = this.expr(a.v, sc, key)
      if (at >= 0) fs[at] = f
    })
    const f = b.make(this, s.line, site)
    const m = fs.length
    return () => { const v: V[] = new Array(m); for (let k = 0; k < m; k++) v[k] = fs[k]?.(); return f(...v) }
  }

  private security(s: Node, args: { name?: string; v: Node }[], sc: Scope, key: string, site: string): Fn {
    const get = (n: string, k: number) => args.find(a => a.name === n)?.v ?? (args[k] && !args[k].name ? args[k].v : undefined)
    const sym = get('symbol', 0), tf = get('timeframe', 1) ?? get('resolution', 1), ex = get('expression', 2)
    if (!sym || !tf || !ex) throw new ScriptError('request.security needs a symbol, a timeframe and an expression', s.line)
    const e = this.expr(ex, sc, key)
    if (this.record) { const r = this.record; return r.key === site ? () => (r.v[this.i] = e()) : e }
    const fs = this.expr(sym, sc, key), ft = this.expr(tf, sc, key)
    let map: V[] | null = null
    return () => {
      if (!map) {
        const want = String(fs())
        const mine = this.o.symbol ?? ''
        if (want && want !== mine && want !== mine.split(':')[1]) throw new ScriptError(`request.security only works with the chart's own symbol, not "${want}". Use a formula symbol or Compare for other markets.`, s.line)
        const raw = String(ft())
        const i = parseInterval(raw || (this.o.interval ?? ''))
        if (!i) throw new ScriptError(`Unknown timeframe "${raw}"`, s.line)
        if (i.ms <= this.o.ms) map = []
        else {
          const hb = aggregate(this.bars, i)
          const sub = new Runner(this.prog, hb, { ...this.o, ms: i.ms, interval: i.key })
          sub.record = { key: site, v: [] }
          sub.run()
          // A bar sees the last higher-timeframe bar that has closed by its own close.
          map = new Array(this.n).fill(NaN)
          let j = -1
          for (let k = 0; k < this.n; k++) {
            while (j + 1 < hb.length && hb[j + 1].t <= this.bars[k].t) j++
            const closes = k < this.n - 1 && j + 1 < hb.length && hb[j + 1].t <= this.bars[k + 1].t
            map[k] = sub.record.v[closes ? j : j - 1] ?? NaN
          }
          this.isTuple = Array.isArray(sub.record.v.find(x => !isNa(x)))
        }
      }
      const own = e()
      return map.length ? (Array.isArray(own) && isNa(map[this.i]) ? own.map(() => NaN) : map[this.i]) : own
    }
  }
  isTuple = false

  private input(name: string, s: Node, args: { name?: string; v: Node }[], sc: Scope, key: string): Fn {
    const kind = name === 'input' ? '' : name.slice(6)
    const pos = ['int', 'float'].includes(kind) ? ['defval', 'title', 'minval', 'maxval', 'step'] : ['defval', 'title']
    const a: Record<string, Node> = dict()
    args.forEach((x, k) => { a[x.name ?? pos[k] ?? `_${k}`] = x.v })
    if (!a.defval) throw new ScriptError('input() needs a default value', s.line)
    const val = (n?: Node) => (n ? this.expr(n, sc, key)() : undefined)
    const isSrc = kind === 'source' || (kind === '' && a.defval.t === 'id' && a.defval.name in this.col)
    const title = val(a.title)
    const k = title ? String(title) : `input ${this.params.length + 1}`
    let d: ParamDef
    if (isSrc) d = { k, label: k, type: 'source', def: a.defval.t === 'id' ? a.defval.name : 'close' }
    else {
      const def = val(a.defval)
      const opts = a.options ? (val(a.options) as V[]) : null
      d = { k, label: k, type: opts ? 'select' : kind === 'bool' || typeof def === 'boolean' ? 'bool' : kind === 'color' || (typeof def === 'string' && def[0] === '#') ? 'color' : kind === 'int' || (kind === '' && Number.isInteger(def)) ? 'int' : typeof def === 'number' ? 'float' : 'select', def, min: val(a.minval), max: val(a.maxval), step: val(a.step) ?? (kind === 'float' ? 0.1 : 1), options: opts?.map(o => ({ v: String(o), label: String(o) })) ?? (typeof def === 'string' && kind !== 'color' ? [{ v: def, label: def }] : undefined) }
      if (opts && typeof def === 'number') d.def = String(def)
    }
    if (!this.params.some(p => p.k === k)) this.params.push(d)
    const given = (this.o.params && Object.hasOwn(this.o.params, k) ? this.o.params[k] : d.def)
    if (isSrc) { const c = this.col[given as string] ?? this.col.close; return () => c[this.i] }
    const v: V = d.type === 'select' && typeof val(a.defval) === 'number' ? Number(given) : given
    return () => v
  }
}

/* ================================================================= built-in functions */

const BUILTINS: Record<string, Builtin> = dict()
const def = (name: string, args: string, make: Builtin['make']) => { BUILTINS[name] = { args: args ? args.split(' ') : [], make } }
/** Pure functions need no per-call-site state. */
const pure = (name: string, args: string, f: (...a: V[]) => V) => def(name, args, () => f)
const num = (x: V) => (x === true ? 1 : x === false ? 0 : x === undefined ? NaN : (x as number))

for (const k of ['abs', 'sqrt', 'exp', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'floor', 'ceil', 'log10', 'sign'] as const) pure(`math.${k}`, 'number', x => Math[k](x))
pure('math.log', 'number', Math.log)
pure('math.pow', 'base exponent', (a, b) => a ** b)
pure('math.max', '', (...a) => (a.some(isNa) ? NaN : Math.max(...a)))
pure('math.min', '', (...a) => (a.some(isNa) ? NaN : Math.min(...a)))
pure('math.avg', '', (...a) => a.reduce((x, y) => x + y, 0) / a.length)
pure('math.round', 'number precision', (x, p = 0) => Math.round(x * 10 ** p) / 10 ** p)
def('math.round_to_mintick', 'number', r => x => Math.round(x / r.mintick()) * r.mintick())
pure('math.todegrees', 'radians', x => (x * 180) / Math.PI)
pure('math.toradians', 'degrees', x => (x * Math.PI) / 180)
def('math.sum', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return win(h, n, a => a.reduce((p, q) => p + q, 0)) } })
def('math.random', 'min max seed', () => { let s = 7; return (a = 0, b = 1) => { s = (s * 16807) % 2147483647; return a + ((b - a) * s) / 2147483647 } })
pure('na', 'x', isNa)
pure('nz', 'source replacement', (x, r = 0) => (isNa(x) ? r : x))
def('fixnan', 'source', () => { let p: V = NaN; return x => (isNa(x) ? p : (p = x)) })
pure('int', 'x', x => Math.trunc(x))
pure('float', 'x', x => x)
pure('bool', 'x', truthy)
pure('string', 'x', String)
pure('timestamp', 'a b c d e f', (...a) => { const v = typeof a[0] === 'string' && !/^\d/.test(a[0]) && a.length > 1 ? a.slice(1) : a; return typeof v[0] === 'string' ? Date.parse(v[0]) : Date.UTC(v[0], v[1] - 1, v[2] ?? 1, v[3] ?? 0, v[4] ?? 0, v[5] ?? 0) })
for (const [k, f] of [['year', (d: Date) => d.getUTCFullYear()], ['month', (d: Date) => d.getUTCMonth() + 1], ['dayofmonth', (d: Date) => d.getUTCDate()], ['dayofweek', (d: Date) => d.getUTCDay() + 1], ['hour', (d: Date) => d.getUTCHours()], ['minute', (d: Date) => d.getUTCMinutes()]] as const) pure(k, 'time', t => f(new Date(t)))

const fmtNum = (x: V, f?: string) => {
  if (isNa(x)) return 'NaN'
  if (typeof x !== 'number') return String(x)
  if (f === 'percent') return `${x.toFixed(2)}%`
  const m = typeof f === 'string' && /[#0](?:\.([#0]+))?/.exec(f)
  if (m) return m[1] ? (m[1].includes('0') ? x.toFixed(m[1].length) : String(+x.toFixed(m[1].length))) : String(Math.round(x))
  return String(+x.toPrecision(10))
}
pure('str.tostring', 'value format', fmtNum)
pure('str.format', '', (f, ...a) => String(f).replace(/\{(\d+)(?:,[^}]*?([#0.]+)?)?\}/g, (_, k, q) => fmtNum(a[+k], q)))
pure('str.length', 'string', s => String(s).length)
pure('str.contains', 'source str', (s, q) => String(s).includes(q))
pure('str.upper', 'source', s => String(s).toUpperCase())
pure('str.lower', 'source', s => String(s).toLowerCase())
pure('str.replace_all', 'source target replacement', (s, a, b) => String(s).split(a).join(b))
pure('str.split', 'string separator', (s, q) => String(s).split(q))
pure('str.startswith', 'source str', (s, q) => String(s).startsWith(q))
pure('str.endswith', 'source str', (s, q) => String(s).endsWith(q))
pure('str.tonumber', 'string', s => parseFloat(s))

pure('color.new', 'color transp', withTransp)
pure('color.rgb', 'red green blue transp', (r, g, b, t = 0) => `rgba(${r},${g},${b},${1 - t / 100})`)
pure('color.from_gradient', 'value bottom_value top_value bottom_color top_color', (v, a, z, c1, c2) => {
  const f = Math.max(0, Math.min(1, (v - a) / (z - a || 1))), p = (c: string) => (withTransp(c, 0) as string).match(/[\d.]+/g)!.map(Number), x = p(c1), y = p(c2)
  return `rgb(${[0, 1, 2].map(k => Math.round(x[k] + (y[k] - x[k]) * f)).join(',')})`
})

/* ---- ta.* : incremental versions that agree with the batch ones in ta.ts */
const win = (h: Hist, len: number, f: (a: number[]) => number) => {
  len = Math.floor(len)
  if (!(len >= 1) || !h.full(len)) return NaN
  const a = h.a.slice(-len)
  return a.some(Number.isNaN) ? NaN : f(a)
}
const mean = (a: number[]) => { let s = 0; for (const x of a) s += x; return s / a.length }
const sd = (a: number[], biased = true) => { const m = mean(a); let s = 0; for (const x of a) s += (x - m) ** 2; return Math.sqrt(s / Math.max(1, a.length - (biased ? 0 : 1))) }
const smoother = (alpha: (len: number) => number) => () => {
  let p = NaN, s = 0, c = 0
  return (x: number, len: number) => {
    x = num(x)
    if (Number.isNaN(x)) return p
    if (Number.isNaN(p)) { s += x; if (++c >= len) p = s / c; return p }
    return (p += alpha(len) * (x - p))
  }
}
const EMA = smoother(l => 2 / (l + 1)), RMA = smoother(l => 1 / l)
const WMA = () => { const h = new Hist(); return (x: number, n: number) => { h.push(x); return win(h, n, a => { let s = 0; a.forEach((v, k) => (s += v * (k + 1))); return s / ((a.length * (a.length + 1)) / 2) }) } }
const SMA = () => { const h = new Hist(); return (x: number, n: number) => { h.push(num(x)); return win(h, n, mean) } }
def('ta.sma', 'source length', SMA)
def('ta.ema', 'source length', EMA)
def('ta.rma', 'source length', RMA)
def('ta.wma', 'source length', WMA)
def('ta.hma', 'source length', () => { const a = WMA(), b = WMA(), c = WMA(); return (x, n) => c(2 * a(x, Math.max(1, Math.floor(n / 2))) - b(x, n), Math.max(1, Math.round(Math.sqrt(n)))) })
def('ta.vwma', 'source length', r => { const a = SMA(), b = SMA(); return (x, n) => a(x * r.col.volume[r.i], n) / b(r.col.volume[r.i], n) })
def('ta.alma', 'series length offset sigma', () => { const h = new Hist(); return (x, n, o = 0.85, g = 6) => { h.push(x); return win(h, n, a => { const m = o * (n - 1), s = n / g; let w = 0, t = 0; a.forEach((v, k) => { const e = Math.exp(-((k - m) ** 2) / (2 * s * s)); w += e; t += v * e }); return t / w }) } })
def('ta.swma', 'source', () => { const h = new Hist(); return x => { h.push(x); return win(h, 4, a => (a[0] + 2 * a[1] + 2 * a[2] + a[3]) / 6) } })
def('ta.linreg', 'source length offset', () => { const h = new Hist(); return (x, n, o = 0) => { h.push(x); return win(h, n, a => { let sx = 0, sy = 0, sxy = 0, sxx = 0; a.forEach((y, k) => { sx += k; sy += y; sxy += k * y; sxx += k * k }); const m = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1); return (sy - m * sx) / n + m * (n - 1 - o) }) } })
def('ta.stdev', 'source length biased', () => { const h = new Hist(); return (x, n, b = true) => { h.push(x); return win(h, n, a => sd(a, b)) } })
def('ta.variance', 'source length biased', () => { const h = new Hist(); return (x, n, b = true) => { h.push(x); return win(h, n, a => sd(a, b) ** 2) } })
def('ta.dev', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return win(h, n, a => { const m = mean(a); return mean(a.map(v => Math.abs(v - m))) }) } })
def('ta.median', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return win(h, n, a => median(a)) } })
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
def('ta.percentrank', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return win(h, n + 1, a => (100 * a.slice(0, -1).filter(v => v <= x).length) / n) } })
def('ta.correlation', 'source1 source2 length', () => { const p = new Hist(), q = new Hist(); return (x, y, n) => { p.push(x); q.push(y); return win(p, n, a => { const b = q.a.slice(-n), ma = mean(a), mb = mean(b); let c = 0, u = 0, v = 0; a.forEach((z, k) => { c += (z - ma) * (b[k] - mb); u += (z - ma) ** 2; v += (b[k] - mb) ** 2 }); return c / (Math.sqrt(u * v) || 1) }) } })
/** highest(length) and highest(source, length) are both allowed. */
const ext = (key: 'high' | 'low', f: (a: number[]) => number): Builtin['make'] => r => { const h = new Hist(); return (x, n) => { const two = n !== undefined; h.push(two ? x : r.col[key][r.i]); return win(h, two ? n : x, f) } }
const spreadMax = (a: number[]) => { let m = -Infinity; for (const x of a) if (x > m) m = x; return m }
const spreadMin = (a: number[]) => { let m = Infinity; for (const x of a) if (x < m) m = x; return m }
def('ta.highest', 'source length', ext('high', spreadMax))
def('ta.lowest', 'source length', ext('low', spreadMin))
def('ta.highestbars', 'source length', ext('high', a => a.lastIndexOf(spreadMax(a)) - a.length + 1))
def('ta.lowestbars', 'source length', ext('low', a => a.lastIndexOf(spreadMin(a)) - a.length + 1))
def('ta.change', 'source length', () => { const h: V[] = []; return (x, n = 1) => { h.push(x); const p = h[h.length - 1 - n]; return typeof x === 'boolean' ? p !== undefined && p !== x : p === undefined ? NaN : x - p } })
def('ta.mom', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return h.full(n + 1) ? x - h.back(n) : NaN } })
def('ta.roc', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return h.full(n + 1) ? (100 * (x - h.back(n))) / h.back(n) : NaN } })
def('ta.cum', 'source', () => { let s = 0; return x => (s += isNa(x) ? 0 : x) })
def('ta.tr', 'handle_na', r => () => r.tr(r.i))
def('ta.atr', 'length', r => { const f = RMA(); return n => f(r.i ? r.tr(r.i) : NaN, n) })
def('ta.rsi', 'source length', () => { const u = RMA(), d = RMA(); let p = NaN; return (x, n) => { const c = x - p; p = x; const a = u(Number.isNaN(c) ? NaN : Math.max(c, 0), n), b = d(Number.isNaN(c) ? NaN : Math.max(-c, 0), n); return Number.isNaN(a) ? NaN : b === 0 ? (a === 0 ? 50 : 100) : 100 - 100 / (1 + a / b) } })
def('ta.macd', 'source fastlen slowlen siglen', () => { const a = EMA(), b = EMA(), c = EMA(); let k = 0; return (x, f, s, g) => { k++; const z = a(k > s - f ? x : NaN, f) - b(x, s), y = c(z, g); return [z, y, z - y] } })
def('ta.stoch', 'source high low length', () => { const h = new Hist(), l = new Hist(); return (x, hi, lo, n) => { h.push(hi); l.push(lo); const a = win(h, n, spreadMax), b = win(l, n, spreadMin); return a === b ? 50 : (100 * (x - b)) / (a - b) } })
def('ta.cci', 'source length', () => { const h = new Hist(); return (x, n) => { h.push(x); return win(h, n, a => { const m = mean(a), d = mean(a.map(v => Math.abs(v - m))); return d ? (x - m) / (0.015 * d) : 0 }) } })
def('ta.wpr', 'length', r => { const f = BUILTINS['ta.stoch'].make(r, 0, ''); return n => f(r.col.close[r.i], r.col.high[r.i], r.col.low[r.i], n) - 100 })
def('ta.mfi', 'series length', r => { const u = new Hist(), d = new Hist(); let p = NaN; return (x, n) => { const f = x * r.col.volume[r.i]; u.push(Number.isNaN(p) ? NaN : x > p ? f : 0); d.push(Number.isNaN(p) ? NaN : x < p ? f : 0); p = x; const a = win(u, n, mean), b = win(d, n, mean); return Number.isNaN(a) ? NaN : a + b ? (100 * a) / (a + b) : 50 } })
def('ta.cmo', 'series length', () => { const u = new Hist(), d = new Hist(); let p = NaN; return (x, n) => { const c = x - p; p = x; u.push(Math.max(c, 0)); d.push(Math.max(-c, 0)); const a = win(u, n, mean), b = win(d, n, mean); return (100 * (a - b)) / (a + b || 1) } })
def('ta.tsi', 'source short_length long_length', () => { const a = EMA(), b = EMA(), c = EMA(), d = EMA(); let p = NaN; return (x, s, l) => { const m = x - p; p = x; const u = b(a(m, l), s), v = d(c(Math.abs(m), l), s); return v ? u / v : NaN } })
def('ta.bb', 'series length mult', () => { const h = new Hist(); return (x, n, k) => { h.push(x); const m = win(h, n, mean), s = win(h, n, a => sd(a)); return [m, m + k * s, m - k * s] } })
def('ta.bbw', 'series length mult', () => { const h = new Hist(); return (x, n, k) => { h.push(x); return (2 * k * win(h, n, a => sd(a))) / win(h, n, mean) } })
def('ta.kc', 'series length mult useTrueRange', r => { const a = EMA(), b = EMA(); return (x, n, k, t = true) => { const m = a(x, n), s = b(t ? r.tr(r.i) : r.col.high[r.i] - r.col.low[r.i], n); return [m, m + k * s, m - k * s] } })
def('ta.dmi', 'diLength adxSmoothing', r => {
  const a = RMA(), b = RMA(), c = RMA(), d = RMA()
  return (n, s) => {
    const i = r.i, { high: h, low: l } = r.col
    if (!i) return [NaN, NaN, NaN]
    const u = h[i] - h[i - 1], w = l[i - 1] - l[i], t = a(r.tr(i), n)
    const p = (100 * b(u > w && u > 0 ? u : 0, n)) / t, m = (100 * c(w > u && w > 0 ? w : 0, n)) / t
    return [p, m, d(Number.isNaN(p) ? NaN : p + m ? (100 * Math.abs(p - m)) / (p + m) : 0, s)]
  }
})
def('ta.supertrend', 'factor atrPeriod', r => {
  const a = RMA(); let u = NaN, d = NaN, k = 1
  return (f, n) => {
    const i = r.i, c = r.col.close, v = a(i ? r.tr(i) : NaN, n), m = r.col.hl2[i]
    if (Number.isNaN(v)) return [NaN, NaN]
    const pu = u, pd = d, nu = m + f * v, nd = m - f * v
    u = Number.isNaN(pu) || nu < pu || c[i - 1] > pu ? nu : pu
    d = Number.isNaN(pd) || nd > pd || c[i - 1] < pd ? nd : pd
    if (!Number.isNaN(pu)) { if (k === 1 && c[i] < d) k = -1; else if (k === -1 && c[i] > u) k = 1 }
    // Pine's convention: direction is -1 in an uptrend
    return [k === 1 ? d : u, -k]
  }
})
def('ta.sar', 'start inc max', r => { let v: Arr | null = null; return (s, n, m) => (v ??= T.psar(r.col.high, r.col.low, s, n, m).sar)[r.i] })
def('ta.vwap', 'source', r => { let pv = 0, vv = 0, day = NaN; return x => { const d = bucketStart(r.col.time[r.i], parseInterval('1D')!); if (d !== day) { day = d; pv = 0; vv = 0 } pv += x * r.col.volume[r.i]; vv += r.col.volume[r.i]; return vv ? pv / vv : NaN } })
const crossMk = (up: boolean, dn: boolean): Builtin['make'] => () => { let pa = NaN, pb = NaN; return (a, b) => { const r = (up && a > b && pa <= pb) || (dn && a < b && pa >= pb); pa = a; pb = b; return r } }
def('ta.crossover', 'source1 source2', crossMk(true, false))
def('ta.crossunder', 'source1 source2', crossMk(false, true))
def('ta.cross', 'source1 source2', crossMk(true, true))
const mono = (s: number): Builtin['make'] => () => { const h = new Hist(); return (x, n) => { h.push(x); if (!h.full(n + 1)) return false; for (let k = 0; k < n; k++) if (!(s * (h.back(k) - h.back(k + 1)) > 0)) return false; return true } }
def('ta.rising', 'source length', mono(1))
def('ta.falling', 'source length', mono(-1))
def('ta.barssince', 'condition', () => { let k = NaN; return c => (k = truthy(c) ? 0 : k + 1) })
def('ta.valuewhen', 'condition source occurrence', () => { const a: V[] = []; return (c, x, o = 0) => { if (truthy(c)) a.push(x); return a[a.length - 1 - o] ?? NaN } })
/** pivothigh(left, right) and pivothigh(source, left, right) */
const piv = (key: 'high' | 'low', s: number): Builtin['make'] => r => { const h = new Hist(); return (a, b, c) => { const [L, R] = c === undefined ? [a, b] : [b, c]; h.push(c === undefined ? r.col[key][r.i] : a); if (!h.full(L + R + 1)) return NaN; const m = h.back(R); for (let k = 0; k <= L + R; k++) if (k !== R && (k > R ? s * h.back(k) >= s * m : s * h.back(k) > s * m)) return NaN; return m } }
def('ta.pivothigh', 'source leftbars rightbars', piv('high', 1))
def('ta.pivotlow', 'source leftbars rightbars', piv('low', -1))

/* ---- arrays */
const room = (n: number) => { if (n > 1e5) throw new Error('Array is too large') }
for (const k of ['new', 'new_float', 'new_int', 'new_bool', 'new_string', 'new_color', 'new_line', 'new_label', 'new_box']) pure(`array.${k}`, 'size initial_value', (n = 0, v = NaN) => { room(n); return new Array(Math.max(0, Math.floor(n) || 0)).fill(v) })
pure('array.from', '', (...a) => a)
pure('array.size', 'id', a => a.length)
pure('array.push', 'id value', (a, v) => { room(a.length + 1); a.push(v) })
pure('array.pop', 'id', a => a.pop() ?? NaN)
pure('array.shift', 'id', a => a.shift() ?? NaN)
pure('array.unshift', 'id value', (a, v) => { room(a.length + 1); a.unshift(v) })
pure('array.get', 'id index', (a, i) => (typeof i === 'number' ? a[i] ?? NaN : NaN))
pure('array.set', 'id index value', (a, i, v) => { if (typeof i === 'number' && i >= 0 && i < a.length) a[i] = v })
pure('array.clear', 'id', a => { a.length = 0 })
pure('array.first', 'id', a => a[0] ?? NaN)
pure('array.last', 'id', a => a[a.length - 1] ?? NaN)
pure('array.sum', 'id', a => a.reduce((x: number, y: number) => x + y, 0))
pure('array.avg', 'id', mean)
pure('array.max', 'id', a => (a.length ? spreadMax(a) : NaN))
pure('array.min', 'id', a => (a.length ? spreadMin(a) : NaN))
pure('array.median', 'id', median)
pure('array.stdev', 'id', a => sd(a))
pure('array.includes', 'id value', (a, v) => a.includes(v))
pure('array.indexof', 'id value', (a, v) => a.indexOf(v))
pure('array.sort', 'id order', (a, o) => { a.sort((x: number, y: number) => (o === 'descending' ? y - x : x - y)) })
pure('array.reverse', 'id', a => { a.reverse() })
pure('array.remove', 'id index', (a, i) => a.splice(i, 1)[0] ?? NaN)
pure('array.insert', 'id index value', (a, i, v) => { room(a.length + 1); a.splice(i, 0, v) })
pure('array.slice', 'id a b', (a, x, y) => a.slice(x, y))
pure('array.join', 'id separator', (a, s = ',') => a.join(s))
pure('array.fill', 'id value', (a, v) => { a.fill(v) })

/* ---- output */
def('indicator', 'title shorttitle overlay', r => (t, _s, o) => { if (r.i === 0) { if (t) r.title = String(t); r.overlay = truthy(o) } })
BUILTINS.study = BUILTINS.indicator
pure('strategy', 'title', () => NaN)
const STYLE = dict<PlotType>({ style_line: 'line', style_linebr: 'line', style_stepline: 'step', style_steplinebr: 'step', style_histogram: 'hist', style_columns: 'columns', style_area: 'area', style_areabr: 'area', style_circles: 'dots', style_cross: 'cross' })
def('plot', 'series title color linewidth style trackprice histbase offset join editable show_last display', r => {
  let me: Runner['plots'][number] | null = null
  return (v, title, color, width, style, _t, _h, offset, _j, _e, _l, display) => {
    if (r.record) return NaN
    if (!me) {
      const k = r.plots.length
      me = { k: `p${k}`, label: title ? String(title) : `Plot ${k + 1}`, color: typeof color === 'string' ? color : ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'][k % 5], type: display === 'none' ? 'none' : STYLE[style] ?? 'line', width: width ?? 1.5, v: T.arr(r.n), colors: null }
      r.plots.push(me)
    }
    const at = r.i + (offset || 0)
    if (at >= 0 && at < r.n) {
      me.v[at] = num(v)
      if (color !== undefined && (isNa(color) || color !== me.color)) { me.colors ??= new Array(r.n).fill(me.color); me.colors[at] = isNa(color) ? null : color }
      else if (me.colors) me.colors[at] = me.color
    }
    return me
  }
})
def('hline', 'price title color linestyle linewidth', r => { let h: V = null; return (p, _t, c) => { if (!h && !r.record) { h = { v: p, color: typeof c === 'string' ? c : undefined, dash: [4, 4], hl: true }; r.hlines.push(h) } return h } })
def('fill', 'plot1 plot2 color title', r => { let f: Fill | null = null; return (a, b, c) => { if (r.record || !a || !b) return; if (!f) { f = { a: a.hl ? a.v : a.k, b: b.hl ? b.v : b.k, color: 'rgba(128,128,128,.1)' }; r.fills.push(f) } if (typeof c === 'string') { const ref = (q: V) => (q.hl ? q.v : q.v[r.i]); if (ref(a) >= ref(b)) f.color = c; else f.color2 = c; f.color2 ??= c } } })
def('bgcolor', 'color offset', r => c => { if (!r.record && typeof c === 'string') (r.bg ??= new Array(r.n).fill(null))[r.i] = c })
def('barcolor', 'color offset', r => c => { if (!r.record && typeof c === 'string') (r.barColors ??= new Array(r.n).fill(null))[r.i] = c })
const SHAPES = dict<Marker['shape']>({ triangleup: 'up', arrowup: 'up', triangledown: 'down', arrowdown: 'down', circle: 'circle', square: 'square', diamond: 'diamond', cross: 'cross', xcross: 'cross', labelup: 'label', labeldown: 'label', flag: 'flag' })
const mark = (r: Runner, v: V, loc: string, shape: Marker['shape'], color: V, text: V, size?: string) => {
  if (r.record || isNa(v) || v === false || v === 0 || r.markers.length > 20000) return
  const pos = loc === 'belowbar' || loc === 'bottom' ? 'below' : loc === 'absolute' ? 'at' : 'above'
  r.markers.push({ i: r.i, pos, price: pos === 'at' ? num(v) : undefined, shape, color: typeof color === 'string' ? color : '#338ced', text: isNa(text) || text === '' ? undefined : String(text), size: ({ tiny: 3, small: 4, normal: 5, large: 7, huge: 9 } as Record<string, number>)[size ?? ''] })
}
def('plotshape', 'series title style location color offset text textcolor editable size', r => (v, _t, s, l, c, _o, tx, _tc, _e, z) => mark(r, v, l, SHAPES[s] ?? 'cross', c, tx, z))
def('plotchar', 'series title char location color offset text textcolor editable size', r => (v, _t, ch, l, c, _o, tx) => mark(r, v, l, 'none', c, [ch, tx].filter(q => q && !isNa(q)).join(' ')))
def('plotarrow', 'series title colorup colordown', r => (v, _t, u, d) => mark(r, v, v > 0 ? 'belowbar' : 'abovebar', v > 0 ? 'up' : 'down', v > 0 ? u ?? r.o.up : d ?? r.o.down, undefined))
def('alertcondition', 'condition title message', r => { let s: Signal | null = null; return (c, t, m) => { if (r.record) return; if (!s) { s = { k: `a${r.signals.length}`, label: String(t || m || `Alert ${r.signals.length + 1}`), at: new Uint8Array(r.n) }; r.signals.push(s) } if (truthy(c)) s.at[r.i] = 1 } })
def('alert', 'message freq', r => m => { if (r.record) return; let s = r.signals.find(q => q.k === 'alert'); if (!s) { s = { k: 'alert', label: 'alert() calls', at: new Uint8Array(r.n) }; r.signals.push(s) } s.at[r.i] = 1; void m })

/* ---- drawings */
def('line.new', 'x1 y1 x2 y2 xloc extend color style width', r => (x1, y1, x2, y2, _x, extend, color, style, width) => { const l = { x1, y1, x2, y2, extend, color: color ?? '#338ced', style, width: width ?? 1, gone: false }; if (!r.record) r.lines.push(l); if (r.lines.length > 5000) r.lines.splice(0, 2000); return l })
def('label.new', 'x y text xloc yloc color style textcolor size textalign tooltip', r => (x, y, text, _x, yl, color) => { const i = Math.max(0, Math.min(r.n - 1, x)); const l = { x, y: yl === 'abovebar' ? r.col.high[i] : yl === 'belowbar' ? r.col.low[i] : y, text: text ?? '', color: typeof color === 'string' ? color : '#338ced', gone: false }; if (!r.record) r.labels.push(l); if (r.labels.length > 5000) r.labels.splice(0, 2000); return l })
def('box.new', 'left top right bottom border_color border_width border_style extend xloc bgcolor text', r => (left, top, right, bottom, border_color, _w, _s, _e, _x, bgcolor, text) => { const b = { left, top, right, bottom, border_color: border_color ?? '#338ced', bgcolor: bgcolor ?? 'rgba(51,140,237,.1)', text, gone: false }; if (!r.record) r.boxes.push(b); if (r.boxes.length > 5000) r.boxes.splice(0, 2000); return b })
for (const ns of ['line', 'label', 'box']) {
  pure(`${ns}.delete`, 'id', l => { if (!isNa(l)) l.gone = true })
  for (const k of ['x1', 'y1', 'x2', 'y2', 'x', 'y', 'color', 'style', 'width', 'extend', 'text', 'left', 'right', 'top', 'bottom', 'bgcolor', 'border_color']) pure(`${ns}.set_${k}`, 'id v', (l, v) => { if (!isNa(l)) l[k] = v })
  for (const k of ['x1', 'y1', 'x2', 'y2', 'x', 'y', 'text', 'left', 'right', 'top', 'bottom']) pure(`${ns}.get_${k}`, 'id', l => (isNa(l) ? NaN : l[k]))
  pure(`${ns}.set_xy1`, 'id x y', (l, x, y) => { if (!isNa(l)) { l.x1 = x; l.y1 = y } })
  pure(`${ns}.set_xy2`, 'id x y', (l, x, y) => { if (!isNa(l)) { l.x2 = x; l.y2 = y } })
  pure(`${ns}.set_xy`, 'id x y', (l, x, y) => { if (!isNa(l)) { l.x = x; l.y = y } })
}
pure('label.set_textcolor', 'id v', () => NaN)
def('table.new', 'position columns rows bgcolor frame_color frame_width border_color border_width', r => () => { if (!r.record) r.table ??= []; return r.table ?? [] })
pure('table.cell', 'table_id column row text width height text_color text_halign text_valign text_size bgcolor', (t, c, w, text, _a, _b, color) => { while (t.length <= w) t.push([]); while (t[w].length <= c) t[w].push({ text: '' }); t[w][c] = { text: String(text ?? ''), color: typeof color === 'string' ? color : undefined } })

/* ---- orders */
const need = (r: Runner, line: number) => { if (!r.broker && !r.record) throw new ScriptError('Order functions need strategy(...) at the top instead of indicator(...)', line); return r.broker }
const un = (x: V) => (isNa(x) ? undefined : (x as number))
const enter = (net: boolean): Builtin['make'] => (r, line) => (id, d, q, l, s, _a, _b, _c, when) => { if (when !== undefined && !truthy(when)) return; need(r, line)?.order(String(id), d === -1 || d === 'short' || d === false ? -1 : 1, { qty: un(q), limit: un(l), stop: un(s), net }) }
def('strategy.entry', 'id direction qty limit stop oca_name oca_type comment when', enter(false))
// Unlike an entry, a plain order adds to or takes from the position by its own size.
def('strategy.order', 'id direction qty limit stop oca_name oca_type comment when', enter(true))
const named = (x: V) => (x === undefined || isNa(x) || x === '' ? undefined : String(x))
def('strategy.close', 'id comment qty qty_percent when', (r, line) => (id, c, qty, pct, when) => {
  // Older scripts write strategy.close("Long", condition).
  const ok = when !== undefined ? when : typeof c === 'boolean' || typeof c === 'number' ? c : true
  const b = need(r, line)
  if (truthy(ok)) b?.close(typeof c === 'string' ? c : 'Exit signal', { from: named(id), qty: un(qty), pct: un(pct) })
})
def('strategy.close_all', 'comment when', (r, line) => (c, when) => { const b = need(r, line); if (when === undefined || truthy(when)) b?.close(typeof c === 'string' ? c : 'Exit signal') })
def('strategy.cancel', 'id', (r, line) => id => { need(r, line)?.cancel(String(id)) })
def('strategy.cancel_all', '', (r, line) => () => { need(r, line)?.cancel() })
def('strategy.exit', 'id from_entry qty qty_percent profit limit loss stop trail_price trail_points trail_offset when', (r, line) => (id, from, qty, pct, profit, limit, loss, stop, tp, tpts, toff, when) => {
  const b = need(r, line), tick = r.mintick(), ticks = (x: V) => (isNa(x) || x === undefined ? undefined : (x as number) * tick)
  if (when !== undefined && !truthy(when)) return
  b?.exit({ id: String(id), from: named(from), qty: un(qty), pct: un(pct), stop: un(stop), loss: ticks(loss), limit: un(limit), profit: ticks(profit), trail: ticks(toff ?? tpts), start: un(tp), gain: toff === undefined ? undefined : ticks(tpts) })
})
