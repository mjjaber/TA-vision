/** Checks for anything that comes from outside: storage, files, backups and links. Bad parts are dropped or replaced. */
import { CHART_TYPES, type ChartType, type PlotStyle, type ScaleMode } from '../chart/Chart'
import { toolById, type Drawing } from '../chart/drawings'
import { isFormula, parseFormula, providerOf } from '../data/feed'
import { OPS, type Cond, type Operand } from '../engine/conditions'
import { defaults, indicatorById } from '../engine/indicators'
import { parseInterval } from '../engine/intervals'
import { isFrom } from '../engine/since'
import type { ParamDef, Params } from '../engine/types'

type Any = any
const obj = (x: unknown): x is Record<string, Any> => !!x && typeof x === 'object' && !Array.isArray(x)
export const list = (x: unknown): Any[] => (Array.isArray(x) ? x : [])
/** A day such as 2026-03-31, or nothing. */
export const date = (x: unknown): string => (typeof x === 'string' && /^(?:19|20)\d\d-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) ? x : '')
export const text = (x: unknown, max: number, or = '') => (typeof x === 'string' ? x.slice(0, max) : or)
export const num = (x: unknown, lo: number, hi: number, or: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : or)
/** Plain colours only. Anything else could make the browser fetch an address. */
export const color = (x: unknown, or: string) => (typeof x === 'string' && /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]{1,40}\)|[a-z]{3,24})$/i.test(x) ? x : or)
const maybe = <K extends string>(k: K, v: unknown) => (v === undefined ? {} : { [k]: v }) as Partial<Record<K, Any>>

/** What the symbol search accepts, so that nothing it accepted is lost later. */
export const FORMULA = { symbols: 40, length: 2000 }
/** A symbol or formula whose sources all exist here, or null. */
export function symbol(x: unknown): string | null {
  const s = typeof x === 'string' && x.length <= FORMULA.length ? x.trim().toUpperCase() : ''
  if (!s) return null
  if (isFormula(s)) { const f = parseFormula(s); return f && f.syms.length <= FORMULA.symbols && f.syms.every(providerOf) ? s : null }
  return /^[A-Z]+:[A-Z0-9.^=_&-]{1,24}$/.test(s) && providerOf(s) ? s : null
}
export const symbols = (x: unknown, max = 2000) => [...new Set(list(x).slice(0, max).map(symbol).filter((s): s is string => !!s))]
export const interval = (x: unknown, or: string) => (typeof x === 'string' && parseInterval(x)?.key) || or

/** Hold each input to what its settings box would accept. Extreme values can freeze a calculation. */
function param(d: ParamDef, v: unknown): Params[string] {
  if (d.type === 'int' || d.type === 'float') { const n = num(v, d.min ?? -1e9, d.max ?? 1e9, d.def as number); return d.type === 'int' ? Math.round(n) : n }
  if (d.type === 'bool') return typeof v === 'boolean' ? v : d.def
  if (d.type === 'color') return color(v, String(d.def))
  if (d.type === 'date') return isFrom(v) ? v : d.def
  if (d.type === 'select') return d.options?.some(o => o.v === v) ? (v as string) : d.def
  return typeof v === 'string' ? v.slice(0, 120) : d.def
}
export function params(id: string, x: unknown): Params {
  const d = indicatorById.get(id), p = obj(x) ? x : {}
  if (d && !id.startsWith('script:')) return Object.fromEntries(d.params.map(q => [q.k, p[q.k] === undefined ? q.def : param(q, p[q.k])]))
  return { ...(d ? defaults(d) : {}), ...Object.fromEntries(Object.entries(p).slice(0, 60).filter(([, v]) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 200))) }
}
const PLOTS = new Set(['line', 'step', 'area', 'hist', 'columns', 'dots', 'cross', 'none'])
const style = (x: unknown): Record<string, PlotStyle> => Object.fromEntries(Object.entries(obj(x) ? x : {}).slice(0, 40).filter(([, v]) => obj(v)).map(([k, v]: [string, Any]) => [k, { ...(v.color !== undefined && color(v.color, '') ? { color: v.color } : {}), ...(v.width !== undefined ? { width: num(v.width, 0.5, 40, 1.5) } : {}), ...(PLOTS.has(v.type) ? { type: v.type } : {}), ...(v.hidden ? { hidden: true } : {}) }]))
export const indicators = (x: unknown, uid: () => string) => list(x).filter(i => obj(i) && typeof i.id === 'string' && (i.id.startsWith('script:') || indicatorById.has(i.id))).slice(0, 200).map(i => ({
  uid: text(i.uid, 40) || uid(), id: i.id as string, params: params(i.id, i.params), style: style(i.style), ...(i.hidden ? { hidden: true } : {}),
  ...(typeof i.tf === 'string' && parseInterval(i.tf) ? { tf: i.tf } : {}), ...(typeof i.wait === 'boolean' ? { wait: i.wait } : {}), ...(typeof i.pane === 'string' ? { pane: i.pane.slice(0, 40) } : {}),
}))

const MODES: ScaleMode[] = ['linear', 'log', 'pct']
export const chartType = (x: unknown): ChartType => (CHART_TYPES.includes(x as ChartType) ? (x as ChartType) : 'candles')
export const scaleMode = (x: unknown): ScaleMode => (MODES.includes(x as ScaleMode) ? (x as ScaleMode) : 'linear')
export const compares = (x: unknown) => list(x).filter(obj).map(c => ({ symbol: symbol(c.symbol), color: color(c.color, '#e76624') })).filter((c): c is { symbol: string; color: string } => !!c.symbol).slice(0, 60)
export const weights = (x: unknown): Record<string, number> => Object.fromEntries(Object.entries(obj(x) ? x : {}).slice(0, 60).filter(([, v]) => typeof v === 'number' && v > 0 && v < 1e4)) as Record<string, number>

/** The years 1900 to 2200. Points far outside would make some tools draw without end. */
const point = (p: Any) => obj(p) && p.t > -2.3e12 && p.t < 7.3e12 && Number.isFinite(p.p)
/** How many points a drawing needs at least. The position tools keep their target and stop as points too. */
const least = (tool: string) => { const n = toolById.get(tool)!.n; return tool === 'long' || tool === 'short' ? 3 : n > 0 ? n : 2 }
export const drawings = (x: unknown, uid: () => string): Drawing[] => list(x).slice(0, 2000).filter(d => obj(d) && toolById.has(d.tool) && Array.isArray(d.pts) && typeof d.symbol === 'string').map((d): Drawing => {
  const s = obj(d.style) ? d.style : {}
  return {
    id: text(d.id, 40) || uid(), tool: d.tool, pts: d.pts.slice(0, 2000).filter(point).map((p: Any) => ({ t: p.t, p: p.p })), symbol: d.symbol.slice(0, FORMULA.length), cell: text(d.cell, 40), pane: text(d.pane, 40, 'main'),
    style: { color: color(s.color, '#338ced'), width: num(s.width, 0.5, 40, 1.5), dash: ([0, 1, 2].includes(s.dash) ? s.dash : 0) as 0 | 1 | 2, fill: !!s.fill, ...(typeof s.text === 'string' ? { text: s.text.slice(0, 10000) } : {}), ...maybe('size', s.size === undefined ? undefined : num(s.size, 6, 80, 13)), ...maybe('qty', s.qty === undefined ? undefined : num(s.qty, 0, 1e12, 1)), ...(Array.isArray(s.levels) ? { levels: s.levels.filter(Number.isFinite).slice(0, 40) } : {}) },
    ...(d.locked ? { locked: true } : {}), ...(d.hidden ? { hidden: true } : {}),
  }
}).filter(d => d.pts.length >= least(d.tool))

function operand(x: Any): Operand | null {
  if (!obj(x)) return null
  if (x.k === 'num') return Number.isFinite(x.v) ? { k: 'num', v: x.v } : null
  if (x.k === 'price') return typeof x.f === 'string' ? { k: 'price', f: x.f.slice(0, 120) } : null
  if (x.k === 'line') return [x.t1, x.p1, x.t2, x.p2].every(Number.isFinite) ? { k: 'line', t1: x.t1, p1: x.p1, t2: x.t2, p2: x.p2 } : null
  if (x.k === 'ind' && typeof x.id === 'string' && (x.id.startsWith('script:') || indicatorById.has(x.id))) return { k: 'ind', id: x.id, p: params(x.id, x.p), plot: text(x.plot, 60) }
  return null
}
/** Conditions that can be evaluated, or null if any of them is broken: dropping one would change what the rule means. */
export function conds(x: unknown): Cond[] | null {
  const out: Cond[] = []
  for (const c of list(x).slice(0, 40)) {
    if (!obj(c)) return null
    const past = Number.isFinite(c.past) && c.past > 1 ? { past: Math.min(500, Math.round(c.past)), ...(c.all === true ? { all: true as const } : {}) } : {}
    if (c.k === 'signal' && typeof c.id === 'string' && (c.id.startsWith('script:') || indicatorById.has(c.id))) { out.push({ k: 'signal', id: c.id, p: params(c.id, c.p), sig: text(c.sig, 60), ...past }); continue }
    const a = operand(c.a), b = operand(c.b)
    if (c.k !== 'cmp' || !a || !b || !OPS.some(o => o.v === c.op)) return null
    out.push({ k: 'cmp', a, op: c.op, b, ...past })
  }
  return out
}
