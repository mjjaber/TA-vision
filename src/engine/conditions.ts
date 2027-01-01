/** Rule conditions shared by alerts, the screener and the no-code strategy builder. */
import { defaults, indicatorById, makeCtx, SOURCES } from './indicators'
import { sinceWords, type Days } from './since'
import type { Arr, Bar, CalcCtx, IndicatorOutput, Params } from './types'

export type Operand =
  | { k: 'price'; f: string }
  | { k: 'num'; v: number }
  | { k: 'ind'; id: string; p: Params; plot: string }
  /** A line through two time/price points, extended both ways (drawn trendlines). */
  | { k: 'line'; t1: number; p1: number; t2: number; p2: number }

export type Op = 'xup' | 'xdn' | 'x' | '>' | '<' | 'rise' | 'fall'
export type Cond = (
  | { k: 'cmp'; a: Operand; op: Op; b: Operand }
  | { k: 'signal'; id: string; p: Params; sig: string }
) & { /** enough if it held on any of so many bars, the last one included */ past?: number; /** it has to hold on all of them */ all?: true }

export const OPS: { v: Op; label: string; unary?: boolean }[] = [
  { v: 'xup', label: 'crosses above' }, { v: 'xdn', label: 'crosses below' }, { v: 'x', label: 'crosses' },
  { v: '>', label: 'is above' }, { v: '<', label: 'is below' },
  { v: 'rise', label: 'rises for N bars', unary: true }, { v: 'fall', label: 'falls for N bars', unary: true },
]

/** How many bars back these rules look, as far as their settings say. */
export const reach = (cs: Cond[]) => Math.max(0, ...cs.map(c => (c.past ?? 0) + Math.max(0, ...(c.k === 'signal' ? [c.p] : [c.a, c.b].map(o => (o.k === 'ind' ? o.p : {}))).flatMap(p => Object.values(p)).filter((v): v is number => typeof v === 'number'))))

/** Averages that never quite forget their start need several times their length before they are right. */
const WINDOW = new Set(['sma', 'wma', 'prior', 'fromhl', 'roc', 'vol', 'rvol', 'donchian', 'mom']), simple = (o: Operand) => o.k !== 'ind' || WINDOW.has(o.id) || ((o.id === 'madist' || o.id === 'bb') && (o.p.type ?? 'SMA') === 'SMA')
/** The days from which these rules count a change. */
export const dated = (cs: Cond[]) => cs.flatMap(c => (c.k === 'cmp' ? [c.a, c.b].flatMap(o => (o.k === 'ind' ? [{ id: o.id, p: o.p }] : [])) : [{ id: c.id, p: c.p }])).flatMap(o => (o.id === 'since' ? [String(o.p.from ?? 'year')] : []))
/** How many bars have to be loaded before these rules are right, besides the days that `dated` names. */
export const needs = (cs: Cond[]) => Math.max(0, ...cs.map(c => {
  if (c.k === 'cmp') { const n = reach([{ ...c, past: 0 }]); return (c.past ?? 0) + (simple(c.a) && simple(c.b) ? Math.round(n * 1.1) + 20 : n * 4) }
  // A signal has lengths that the rule does not name. The heavy analyses only look back, and need nothing before that.
  const d = indicatorById.get(c.id)
  return (c.past ?? 0) + Math.max(c.past ? 300 : 0, reach([{ ...c, past: 0, p: d && !d.heavy ? { ...defaults(d), ...c.p } : c.p }]) * 4)
}))
/** Do they look at everything there is, such as the highest price ever? */
export const endless = (cs: Cond[]) => cs.some(c => c.k === 'cmp' && [c.a, c.b].some(o => o.k === 'ind' && (o.id === 'prior' || o.id === 'fromhl') && o.p.len === 0))

/** One evaluation pass over a set of bars; indicator outputs are cached between conditions. */
export class CondEval {
  ctx: CalcCtx
  private outs = new Map<string, IndicatorOutput>()
  constructor(public bars: Bar[], ms: number, days?: Days) { this.ctx = makeCtx(bars, { ms, days }) }

  indicator(id: string, p: Params): IndicatorOutput {
    const key = id + JSON.stringify(p)
    let o = this.outs.get(key)
    if (!o) {
      const d = indicatorById.get(id)
      if (!d) throw new Error(`Unknown indicator ${id}`)
      o = d.calc(this.ctx, { ...defaults(d), ...p })
      this.outs.set(key, o)
    }
    return o
  }
  series(o: Operand): Arr {
    const n = this.ctx.n
    switch (o.k) {
      case 'num': return new Float64Array(n).fill(o.v)
      case 'price': return this.ctx.src(o.f)
      case 'line': return this.ctx.t.map(t => o.p1 + ((o.p2 - o.p1) * (t - o.t1)) / (o.t2 - o.t1 || 1))
      case 'ind': return this.indicator(o.id, o.p).plots.find(p => p.k === o.plot)?.v ?? new Float64Array(n).fill(NaN)
    }
  }
  run(c: Cond): Uint8Array {
    const k = Math.round(c.past ?? 0), r = this.now(k > 1 && c.k === 'signal' && c.id === 'auto_sr' ? { ...c, p: { ...c.p, past: k } } : c)
    if (!(k > 1)) return r
    const out = new Uint8Array(r.length)
    for (let i = 0, last = -Infinity, run = 0; i < r.length; i++) { if (r[i]) { last = i; run++ } else run = 0; out[i] = +(c.all ? run >= k : i - last < k) }
    return out
  }
  private now(c: Cond): Uint8Array {
    const n = this.ctx.n
    if (c.k === 'signal') return this.indicator(c.id, c.p).signals?.find(s => s.k === c.sig)?.at ?? new Uint8Array(n)
    const r = new Uint8Array(n)
    const a = this.series(c.a)
    if (c.op === 'rise' || c.op === 'fall') {
      const len = Math.max(1, Math.round(c.b.k === 'num' ? c.b.v : 1)), s = c.op === 'rise' ? 1 : -1
      for (let i = len; i < n; i++) { let ok = 1; for (let j = 0; j < len; j++) if (!(s * (a[i - j] - a[i - j - 1]) > 0)) { ok = 0; break } r[i] = ok }
      return r
    }
    const b = this.series(c.b)
    for (let i = 0; i < n; i++) {
      const up = i > 0 && a[i] > b[i] && a[i - 1] <= b[i - 1], dn = i > 0 && a[i] < b[i] && a[i - 1] >= b[i - 1]
      r[i] = +(c.op === '>' ? a[i] > b[i] : c.op === '<' ? a[i] < b[i] : c.op === 'xup' ? up : c.op === 'xdn' ? dn : up || dn)
    }
    return r
  }
  /** All conditions true on the same bar. An empty list is never true. */
  all(cs: Cond[]): Uint8Array {
    const r = new Uint8Array(this.ctx.n)
    if (!cs.length) return r
    const rs = cs.map(c => this.run(c))
    for (let i = 0; i < r.length; i++) r[i] = +rs.every(x => x[i])
    return r
  }
}

const num = (v: number) => String(+v.toPrecision(8))
export function describeOperand(o: Operand): string {
  if (o.k === 'num') return num(o.v)
  if (o.k === 'price') return SOURCES.includes(o.f) ? o.f[0].toUpperCase() + o.f.slice(1) : o.f
  if (o.k === 'line') return 'trendline'
  const d = indicatorById.get(o.id)
  if (!d) return o.id
  if (o.id === 'since') return `Change ${sinceWords(String(o.p.from ?? 'year'))}`
  // The length always, the other settings only up to the last one that was changed.
  const nums = d.params.filter(p => p.type === 'int' || p.type === 'float'), last = nums.findLastIndex(p => (o.p[p.k] ?? p.def) !== p.def)
  const args = nums.slice(0, Math.max(last + 1, nums.length === 1 || nums[0]?.k === 'len' ? 1 : 0)).map(p => o.p[p.k] ?? p.def)
  const plot = d.plots.find(p => p.k === o.plot)
  return `${d.short}${args.length ? ` ${args.join(' ')}` : ''}${d.plots.length > 1 && plot && plot.label !== d.short ? ` ${plot.label}` : ''}`
}
const lately = (c: Cond) => (c.past && c.past > 1 ? `, ${c.all ? 'on each of' : 'in'} the last ${c.past} bars` : '')
export function describe(c: Cond): string {
  if (c.past && c.past > 1) return describe({ ...c, past: undefined }) + lately(c)
  if (c.k === 'signal') {
    const d = indicatorById.get(c.id)
    return `${c.id === 'since' ? describeOperand({ k: 'ind', id: c.id, p: c.p, plot: 'v' }) : d?.short ?? c.id}: ${d?.signals?.find(s => s.k === c.sig)?.label ?? c.sig}`
  }
  const op = OPS.find(o => o.v === c.op)!
  if (op.unary) return `${describeOperand(c.a)} ${op.v === 'rise' ? 'rises' : 'falls'} ${c.b.k === 'num' ? c.b.v : 1} bars in a row`
  return `${describeOperand(c.a)} ${op.label} ${describeOperand(c.b)}${c.a.k === 'ind' && c.a.id === 'since' && c.b.k === 'num' ? '%' : ''}`
}
