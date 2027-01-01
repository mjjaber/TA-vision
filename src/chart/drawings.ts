/**
 * Drawing tools. Each tool turns its anchor points into primitives; the same primitives are
 * painted and hit-tested, so what you see is exactly what you can grab.
 */
import * as ta from '../engine/ta'
import type { Bar } from '../engine/types'
import { volumeProfile } from '../engine/profile'
import { alpha, C } from '../engine/indicators'

export interface Pt { t: number; p: number }
export interface DrawStyle { color: string; width: number; dash: 0 | 1 | 2; fill: boolean; text?: string; size?: number; qty?: number; levels?: number[] }
export interface Drawing { id: string; tool: string; pts: Pt[]; symbol: string; cell: string; pane: string; style: DrawStyle; locked?: boolean; hidden?: boolean }

export interface XY { x: number; y: number }
export type Prim =
  | { k: 'line'; a: XY; b: XY; c: string; w: number; dash?: number[]; ghost?: boolean }
  | { k: 'poly'; pts: XY[]; c?: string; w?: number; fill?: string; open?: boolean; dash?: number[]; solidHit?: boolean }
  | { k: 'ell'; c0: XY; rx: number; ry: number; c?: string; w?: number; fill?: string }
  | { k: 'text'; at: XY; text: string; c: string; size?: number; bg?: string; align?: 'left' | 'center' | 'right'; base?: 'top' | 'middle' | 'bottom'; bold?: boolean }

/** What a tool may ask of the chart. */
export interface Proj {
  x(t: number): number
  y(p: number): number
  t(x: number): number
  p(y: number): number
  i(t: number): number
  w: number
  top: number
  h: number
  bars: Bar[]
  fmt(p: number): string
  fmtTime(t: number): string
  up: string
  down: string
  text: string
  bg: string
  bw: number
  ms: number
}
export interface Tool {
  id: string
  name: string
  group: string
  /** Number of anchor points. 0 = any number of clicks, -1 = freehand. */
  n: number
  style?: Partial<DrawStyle>
  /** Build extra anchors from the first click, so that one-click tools get a useful default size. */
  seed?(p: Pt, P: Proj): Pt[]
  /** Keep related anchors consistent while one handle is dragged. */
  drag?(pts: Pt[], k: number, to: Pt): Pt[]
  prims(d: Drawing, P: Proj, xy: XY[]): Prim[]
}

const dashOf = (s: DrawStyle) => (s.dash === 1 ? [6, 4] : s.dash === 2 ? [2, 3] : undefined)
const ln = (a: XY, b: XY, s: DrawStyle, c = s.color, w = s.width, dash = dashOf(s)): Prim => ({ k: 'line', a, b, c, w, dash })
const tx = (at: XY, text: string, c: string, o: Partial<Extract<Prim, { k: 'text' }>> = {}): Prim => ({ k: 'text', at, text, c, ...o })
const far = (P: Proj) => P.w + 4000
/** Extend a→b to the right edge, the left edge, or both. */
function extend(a: XY, b: XY, P: Proj, left: boolean, right: boolean): [XY, XY] {
  if (Math.abs(b.x - a.x) < 1e-6) return [{ x: a.x, y: left || b.y < a.y ? P.top : a.y }, { x: a.x, y: right || b.y > a.y ? P.top + P.h : b.y }]
  const m = (b.y - a.y) / (b.x - a.x), [l, r] = a.x < b.x ? [a, b] : [b, a], fwd = a.x < b.x
  const goR = fwd ? right : left, goL = fwd ? left : right
  const e = far(P)
  const L = goL ? { x: -e, y: l.y + m * (-e - l.x) } : l, R = goR ? { x: e, y: l.y + m * (e - l.x) } : r
  return fwd ? [L, R] : [R, L]
}
const pct = (a: number, b: number) => `${b >= a ? '+' : ''}${((b / a - 1) * 100).toFixed(2)}%`
const span = (ms: number) => { const m = Math.round(Math.abs(ms) / 6e4), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? `${d}d${h ? ` ${h}h` : ''}` : h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m` }
const barsBetween = (P: Proj, a: Pt, b: Pt) => Math.round(P.i(b.t) - P.i(a.t))
const arrowHead = (a: XY, b: XY, s: DrawStyle): Prim => { const g = Math.atan2(b.y - a.y, b.x - a.x), L = 9 + s.width * 2; return { k: 'poly', pts: [b, { x: b.x - L * Math.cos(g - 0.42), y: b.y - L * Math.sin(g - 0.42) }, { x: b.x - L * Math.cos(g + 0.42), y: b.y - L * Math.sin(g + 0.42) }], fill: s.color } }
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618]
const FIBC: Record<string, string> = { '0': C.gray, '0.236': C.red, '0.382': C.orange, '0.5': C.green, '0.618': C.aqua, '0.786': C.blue, '1': C.gray, '1.272': C.yellow, '1.618': C.blue, '2': C.violet, '2.618': C.pink, '3.618': C.violet, '4.236': C.pink }
const fc = (f: number) => FIBC[String(f)] ?? C.gray
const label = (d: Drawing, at: XY, P: Proj): Prim[] => (d.style.text ? [tx(at, d.style.text, d.style.color, { size: d.style.size ?? 12, align: 'center', base: 'bottom' })] : (void P, []))
const mid = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const names = (xy: XY[], ls: string[], c: string, P: Proj): Prim[] => xy.map((q, k) => { const o = xy[k === 0 ? 1 : k - 1], up = !o || q.y <= o.y; return tx({ x: q.x, y: q.y + (up ? -6 : 6) }, ls[k] ?? '', c, { align: 'center', base: up ? 'bottom' : 'top', bold: true, bg: alphaBg(P.bg) }) })
const alphaBg = (c: string) => (c[0] === '#' ? alpha(c, 0.7) : c)

const fork = (kind: number): Tool['prims'] => (d, P, [a, b, c]) => {
  if (!c) return b ? [ln(a, b, d.style)] : []
  const o = kind === 0 ? a : kind === 1 ? mid(a, b) : { x: a.x, y: (a.y + b.y) / 2 }, m = mid(b, c)
  const out: Prim[] = [ln(b, c, d.style), ln(...extend(o, m, P, false, true), d.style)]
  if (kind) out.push(ln(a, o, d.style, alpha(d.style.color, 0.5)))
  for (const f of [0.5, 1]) for (const q of [b, c]) { const s = { x: m.x + (q.x - m.x) * f, y: m.y + (q.y - m.y) * f }; out.push(ln(...extend(s, { x: s.x + m.x - o.x, y: s.y + m.y - o.y }, P, false, true), d.style, f === 1 ? d.style.color : alpha(d.style.color, 0.5))) }
  return out
}
const wave = (labels: string[], close = false): Tool['prims'] => (d, P, xy) => {
  const out: Prim[] = [{ k: 'poly', pts: xy, c: d.style.color, w: d.style.width, open: true, dash: dashOf(d.style) }]
  if (close && d.style.fill && xy.length >= 3) { out.push({ k: 'poly', pts: xy.slice(0, 3), fill: alpha(d.style.color, 0.12) }); if (xy.length >= 5) out.push({ k: 'poly', pts: xy.slice(2, 5), fill: alpha(d.style.color, 0.12) }) }
  return [...out, ...names(xy, labels, d.style.color, P)]
}
const ratio = (a: Pt, b: Pt, c: Pt) => (Math.abs(c.p - b.p) / (Math.abs(b.p - a.p) || 1)).toFixed(3)

const position = (dir: 1 | -1): Pick<Tool, 'seed' | 'drag' | 'prims'> => ({
  seed(p, P) {
    const n = P.bars.length, a = ta.last(ta.atr(ta.from(P.bars, b => b.h), ta.from(P.bars, b => b.l), ta.from(P.bars, b => b.c), Math.min(14, Math.max(1, n - 1)))) || p.p * 0.01
    const t2 = P.t(P.x(p.t) + Math.max(90, P.bw * 24))
    return [p, { t: t2, p: p.p + dir * 3 * a }, { t: t2, p: p.p - dir * 1.5 * a }]
  },
  drag(pts, k, to) {
    const q = pts.map(x => ({ ...x }))
    if (k === 0) q[0] = to
    else { q[k] = { t: to.t, p: to.p }; q[3 - k].t = to.t; const e = q[0].p, tgt = k === 1; q[k].p = (tgt ? dir : -dir) === 1 ? Math.max(e, to.p) : Math.min(e, to.p) }
    return q
  },
  prims(d, P, [e, t, s]) {
    const [pe, pt, ps] = d.pts, out: Prim[] = []
    const box = (y: number, c: string) => out.push({ k: 'poly', pts: [e, { x: t.x, y: e.y }, { x: t.x, y }, { x: e.x, y }], fill: alpha(c, 0.18), solidHit: true })
    box(t.y, P.up); box(s.y, P.down)
    out.push(ln(e, { x: t.x, y: e.y }, d.style, C.gray, 1, undefined))
    // How the trade would have gone on the bars that exist
    const i1 = Math.max(0, Math.round(P.i(pe.t))), i2 = Math.min(P.bars.length - 1, Math.round(P.i(pt.t)))
    let res = ''
    for (let i = i1 + 1; i <= i2; i++) {
      const b = P.bars[i], hs = dir === 1 ? b.l <= ps.p : b.h >= ps.p, ht = dir === 1 ? b.h >= pt.p : b.l <= pt.p
      if (hs || ht) { res = hs ? 'Stopped' : 'Target hit'; out.push(ln(e, { x: P.x(b.t), y: hs ? s.y : t.y }, d.style, C.gray, 1, [4, 3])); break }
    }
    const rr = Math.abs(pt.p - pe.p) / (Math.abs(pe.p - ps.p) || 1), cx = (e.x + t.x) / 2, risk = d.style.qty ?? 100
    const o = { align: 'center' as const, size: 11, bg: alphaBg(P.bg) }
    out.push(tx({ x: cx, y: t.y + (t.y < e.y ? -5 : 5) }, `Target ${P.fmt(pt.p)} (${pct(pe.p, pt.p)})`, P.up, { ...o, base: t.y < e.y ? 'bottom' : 'top' }))
    out.push(tx({ x: cx, y: s.y + (s.y < e.y ? -5 : 5) }, `Stop ${P.fmt(ps.p)} (${pct(pe.p, ps.p)})`, P.down, { ...o, base: s.y < e.y ? 'bottom' : 'top' }))
    out.push(tx({ x: cx, y: e.y + 4 }, `R:R ${rr.toFixed(2)} · size ${+(risk / (Math.abs(pe.p - ps.p) || 1)).toPrecision(4)} for ${risk} risk${res ? ` · ${res}` : ''}`, P.text, { ...o, base: 'top' }))
    return out
  },
})

export const TOOLS: Tool[] = [
  { id: 'trend', name: 'Trend line', group: 'Lines', n: 2, prims: (d, P, [a, b]) => [ln(a, b, d.style), ...label(d, mid(a, b), P)] },
  { id: 'ray', name: 'Ray', group: 'Lines', n: 2, prims: (d, P, [a, b]) => [ln(...extend(a, b, P, false, true), d.style), ...label(d, mid(a, b), P)] },
  { id: 'extended', name: 'Extended line', group: 'Lines', n: 2, prims: (d, P, [a, b]) => [ln(...extend(a, b, P, true, true), d.style), ...label(d, mid(a, b), P)] },
  { id: 'arrow', name: 'Arrow', group: 'Lines', n: 2, prims: (d, P, [a, b]) => [ln(a, b, d.style), arrowHead(a, b, d.style), ...label(d, mid(a, b), P)] },
  { id: 'info', name: 'Info line', group: 'Lines', n: 2, prims: (d, P, [a, b]) => { const [p, q] = d.pts; const g = (Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI; return [ln(a, b, d.style), tx({ x: b.x + 8, y: b.y }, `${P.fmt(q.p - p.p)} (${pct(p.p, q.p)}) · ${barsBetween(P, p, q)} bars · ${span(q.t - p.t)} · ${g.toFixed(0)}°`, P.text, { bg: alphaBg(P.bg), size: 11, base: 'middle' })] } },
  { id: 'hline', name: 'Horizontal line', group: 'Lines', n: 1, prims: (d, P, [a]) => [ln({ x: -10, y: a.y }, { x: P.w + 10, y: a.y }, d.style), ...(d.style.text ? [tx({ x: P.w - 8, y: a.y - 4 }, d.style.text, d.style.color, { align: 'right', base: 'bottom' })] : [])] },
  { id: 'hray', name: 'Horizontal ray', group: 'Lines', n: 1, prims: (d, P, [a]) => [ln(a, { x: far(P), y: a.y }, d.style), ...(d.style.text ? [tx({ x: a.x + 6, y: a.y - 4 }, d.style.text, d.style.color, { base: 'bottom' })] : [])] },
  { id: 'vline', name: 'Vertical line', group: 'Lines', n: 1, prims: (d, P, [a]) => [ln({ x: a.x, y: P.top }, { x: a.x, y: P.top + P.h }, d.style), ...(d.style.text ? [tx({ x: a.x + 5, y: P.top + 30 }, d.style.text, d.style.color)] : [])] },
  { id: 'cross', name: 'Cross line', group: 'Lines', n: 1, prims: (d, P, [a]) => [ln({ x: -10, y: a.y }, { x: P.w + 10, y: a.y }, d.style), ln({ x: a.x, y: P.top }, { x: a.x, y: P.top + P.h }, d.style)] },
  { id: 'channel', name: 'Parallel channel', group: 'Channels', n: 3, style: { fill: true }, prims: (d, P, [a, b, c]) => {
    if (!c) return b ? [ln(a, b, d.style)] : []
    const m = (b.y - a.y) / (b.x - a.x || 1e-9), off = c.y - (a.y + m * (c.x - a.x)), a2 = { x: a.x, y: a.y + off }, b2 = { x: b.x, y: b.y + off }
    return [...(d.style.fill ? [{ k: 'poly', pts: [a, b, b2, a2], fill: alpha(d.style.color, 0.1) } as Prim] : []), ln(a, b, d.style), ln(a2, b2, d.style), ln({ x: a.x, y: a.y + off / 2 }, { x: b.x, y: b.y + off / 2 }, d.style, alpha(d.style.color, 0.6), 1, [5, 4]), ...label(d, mid(a, b), P)]
  } },
  { id: 'regression', name: 'Regression trend', group: 'Channels', n: 2, style: { fill: true }, prims: (d, P, [a, b]) => {
    const i1 = Math.max(0, Math.round(P.i(Math.min(d.pts[0].t, d.pts[1].t)))), i2 = Math.min(P.bars.length - 1, Math.round(P.i(Math.max(d.pts[0].t, d.pts[1].t)))), n = i2 - i1 + 1
    if (n < 3) return [ln(a, b, d.style)]
    const c = ta.from(P.bars.slice(i1, i2 + 1), q => q.c), r = ta.linreg(c, n), m = r.slope[n - 1], y2 = r.value[n - 1], y1 = y2 - m * (n - 1)
    let s = 0
    c.forEach((v, k) => (s += (v - y1 - m * k) ** 2))
    s = 2 * Math.sqrt(s / n)
    const xa = P.x(P.bars[i1].t), xb = P.x(P.bars[i2].t), q = (o: number): [XY, XY] => [{ x: xa, y: P.y(y1 + o) }, { x: xb, y: P.y(y2 + o) }]
    const U = q(s), D = q(-s)
    return [...(d.style.fill ? [{ k: 'poly', pts: [U[0], U[1], D[1], D[0]], fill: alpha(d.style.color, 0.1) } as Prim] : []), ln(...q(0), d.style, d.style.color, d.style.width, [5, 4]), ln(...U, d.style), ln(...D, d.style), tx({ x: xa, y: D[0].y + 4 }, `R² ${r.r2[n - 1].toFixed(3)}`, d.style.color, { base: 'top', size: 11 })]
  } },
  { id: 'pitchfork', name: 'Pitchfork', group: 'Channels', n: 3, prims: fork(0) },
  { id: 'modschiff', name: 'Modified Schiff pitchfork', group: 'Channels', n: 3, prims: fork(1) },
  { id: 'schiff', name: 'Schiff pitchfork', group: 'Channels', n: 3, prims: fork(2) },

  { id: 'fibret', name: 'Fib retracement', group: 'Fibonacci', n: 2, style: { color: C.gray, fill: true, levels: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618] }, prims: (d, P, [a, b]) => {
    const [p, q] = d.pts, L = Math.min(a.x, b.x), R = Math.max(a.x, b.x, L + 60), out: Prim[] = [ln(a, b, d.style, alpha(C.gray, 0.6), 1, [4, 4])]
    const y = (f: number) => P.y(q.p + (p.p - q.p) * f), lv = d.style.levels ?? FIB
    lv.forEach((f, k) => {
      const c = fc(f)
      if (k && d.style.fill && f <= 1) out.push({ k: 'poly', pts: [{ x: L, y: y(lv[k - 1]) }, { x: R, y: y(lv[k - 1]) }, { x: R, y: y(f) }, { x: L, y: y(f) }], fill: alpha(c, 0.07) })
      out.push(ln({ x: L, y: y(f) }, { x: R, y: y(f) }, d.style, c, d.style.width), tx({ x: L - 5, y: y(f) }, `${f} (${P.fmt(q.p + (p.p - q.p) * f)})`, c, { align: 'right', base: 'middle', size: 11 }))
    })
    return out
  } },
  { id: 'fibext', name: 'Trend-based fib extension', group: 'Fibonacci', n: 3, style: { color: C.gray, fill: true, levels: [0, 0.382, 0.618, 1, 1.272, 1.618, 2.618] }, prims: (d, P, [a, b, c]) => {
    const g = [4, 4], out: Prim[] = b ? [ln(a, b, d.style, alpha(C.gray, 0.6), 1, g)] : []
    if (!c) return out
    const [p, q, r] = d.pts, L = Math.min(b.x, c.x), R = Math.max(b.x, c.x, L + 60)
    out.push(ln(b, c, d.style, alpha(C.gray, 0.6), 1, g))
    for (const f of d.style.levels ?? FIB) { const v = r.p + (q.p - p.p) * f, y = P.y(v); out.push(ln({ x: L, y }, { x: R, y }, d.style, fc(f), d.style.width), tx({ x: L - 5, y }, `${f} (${P.fmt(v)})`, fc(f), { align: 'right', base: 'middle', size: 11 })) }
    return out
  } },
  { id: 'fibchannel', name: 'Fib channel', group: 'Fibonacci', n: 3, prims: (d, P, [a, b, c]) => {
    if (!c) return b ? [ln(a, b, d.style)] : []
    const m = (b.y - a.y) / (b.x - a.x || 1e-9), off = c.y - (a.y + m * (c.x - a.x))
    return FIB.slice(0, 8).flatMap(f => { const s = { x: a.x, y: a.y + off * f }, e = { x: b.x, y: b.y + off * f }; return [ln(s, e, d.style, fc(f)), tx({ x: s.x - 4, y: s.y }, String(f), fc(f), { align: 'right', base: 'middle', size: 11 })] })
  } },
  { id: 'fibtime', name: 'Fib time zone', group: 'Fibonacci', n: 2, prims: (d, P, [a, b]) => { const u = b.x - a.x, out: Prim[] = [ln(a, b, d.style, alpha(d.style.color, 0.5), 1, [4, 4])]; if (Math.abs(u) < 2) return out; for (const f of [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]) { const x = a.x + u * f; if (x < -50 || x > P.w + 50) continue; out.push(ln({ x, y: P.top }, { x, y: P.top + P.h }, d.style, alpha(d.style.color, 0.75)), tx({ x: x + 4, y: P.top + P.h - 6 }, String(f), d.style.color, { base: 'bottom', size: 11 })) } return out } },
  { id: 'fibfan', name: 'Fib speed fan', group: 'Fibonacci', n: 2, prims: (d, P, [a, b]) => [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1].flatMap(f => { const e = { x: b.x, y: a.y + (b.y - a.y) * (1 - f) }; return [ln(...extend(a, e, P, false, true), d.style, fc(f)), tx({ x: b.x + 4, y: e.y }, String(f), fc(f), { base: 'middle', size: 11 })] }) },
  { id: 'fibcircle', name: 'Fib circles', group: 'Fibonacci', n: 2, prims: (d, _P, [a, b]) => { const r = Math.hypot(b.x - a.x, b.y - a.y); return [ln(a, b, d.style, alpha(C.gray, 0.6), 1, [4, 4]), ...[0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618].flatMap((f): Prim[] => [{ k: 'ell', c0: a, rx: r * f, ry: r * f, c: fc(f), w: d.style.width }, tx({ x: a.x, y: a.y + r * f + 3 }, String(f), fc(f), { align: 'center', base: 'top', size: 10 })])] } },
  { id: 'gannbox', name: 'Gann box', group: 'Fibonacci', n: 2, prims: (d, _P, [a, b]) => [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1].flatMap(f => { const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f; return [ln({ x, y: a.y }, { x, y: b.y }, d.style, fc(f)), ln({ x: a.x, y }, { x: b.x, y }, d.style, fc(f)), tx({ x: a.x - 4, y }, String(f), fc(f), { align: 'right', base: 'middle', size: 10 })] }) },
  { id: 'gannfan', name: 'Gann fan', group: 'Fibonacci', n: 2, prims: (d, P, [a, b]) => ([[8, 1], [4, 1], [3, 1], [2, 1], [1, 1], [1, 2], [1, 3], [1, 4], [1, 8]] as const).flatMap(([pr, tm], k) => { const e = { x: a.x + (b.x - a.x) * (tm > pr ? 1 : 1), y: a.y + ((b.y - a.y) * pr) / tm }; const c = [C.violet, C.blue, C.aqua, C.green, C.gray, C.yellow, C.orange, C.red, C.pink][k]; return [ln(...extend(a, e, P, false, true), d.style, c)] }) },

  { id: 'rect', name: 'Rectangle', group: 'Shapes', n: 2, style: { fill: true }, prims: (d, P, [a, b]) => [{ k: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], c: d.style.color, w: d.style.width, dash: dashOf(d.style), fill: d.style.fill ? alpha(d.style.color, 0.15) : undefined }, ...label(d, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 6 }, P)] },
  { id: 'ellipse', name: 'Ellipse', group: 'Shapes', n: 2, style: { fill: true }, prims: (d, P, [a, b]) => [{ k: 'ell', c0: mid(a, b), rx: Math.abs(b.x - a.x) / 2, ry: Math.abs(b.y - a.y) / 2, c: d.style.color, w: d.style.width, fill: d.style.fill ? alpha(d.style.color, 0.15) : undefined }, ...label(d, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 6 }, P)] },
  { id: 'triangle', name: 'Triangle', group: 'Shapes', n: 3, style: { fill: true }, prims: (d, _P, xy) => [{ k: 'poly', pts: xy, c: d.style.color, w: d.style.width, dash: dashOf(d.style), fill: d.style.fill && xy.length > 2 ? alpha(d.style.color, 0.15) : undefined, open: xy.length < 3 }] },
  { id: 'path', name: 'Path (double-click to finish)', group: 'Shapes', n: 0, prims: (d, _P, xy) => [{ k: 'poly', pts: xy, c: d.style.color, w: d.style.width, open: true, dash: dashOf(d.style) }, ...(xy.length > 1 ? [arrowHead(xy[xy.length - 2], xy[xy.length - 1], d.style)] : [])] },
  { id: 'brush', name: 'Brush', group: 'Shapes', n: -1, style: { width: 2 }, prims: (d, _P, xy) => [{ k: 'poly', pts: xy, c: d.style.color, w: d.style.width, open: true }] },
  { id: 'highlighter', name: 'Highlighter', group: 'Shapes', n: -1, style: { width: 14, color: C.yellow }, prims: (d, _P, xy) => [{ k: 'poly', pts: xy, c: alpha(d.style.color, 0.35), w: d.style.width, open: true }] },

  { id: 'text', name: 'Text', group: 'Notes', n: 1, style: { text: 'Text', size: 14 }, prims: (d, _P, [a]) => (d.style.text ?? '').split('\n').map((s, k) => tx({ x: a.x, y: a.y + k * (d.style.size ?? 14) * 1.3 }, s, d.style.color, { size: d.style.size ?? 14, base: 'top' })) },
  { id: 'callout', name: 'Callout', group: 'Notes', n: 2, style: { text: 'Note', size: 12 }, prims: (d, _P, [a, b]) => [ln(a, b, d.style, d.style.color, 1), { k: 'ell', c0: a, rx: 3, ry: 3, fill: d.style.color }, tx(b, d.style.text ?? '', '#ffffff', { bg: d.style.color, size: d.style.size ?? 12, align: 'center', base: 'middle' })] },
  { id: 'pricelabel', name: 'Price label', group: 'Notes', n: 1, prims: (d, P, [a]) => [{ k: 'ell', c0: a, rx: 3, ry: 3, fill: d.style.color }, tx({ x: a.x + 10, y: a.y }, P.fmt(d.pts[0].p), '#ffffff', { bg: d.style.color, size: 12, base: 'middle' })] },
  { id: 'arrowup', name: 'Arrow mark up', group: 'Notes', n: 1, style: { color: C.green }, prims: (d, _P, [a]) => [{ k: 'poly', pts: [a, { x: a.x - 8, y: a.y + 10 }, { x: a.x - 3, y: a.y + 10 }, { x: a.x - 3, y: a.y + 20 }, { x: a.x + 3, y: a.y + 20 }, { x: a.x + 3, y: a.y + 10 }, { x: a.x + 8, y: a.y + 10 }], fill: d.style.color, solidHit: true }, ...(d.style.text ? [tx({ x: a.x, y: a.y + 24 }, d.style.text, d.style.color, { align: 'center', base: 'top' })] : [])] },
  { id: 'arrowdown', name: 'Arrow mark down', group: 'Notes', n: 1, style: { color: C.red }, prims: (d, _P, [a]) => [{ k: 'poly', pts: [a, { x: a.x - 8, y: a.y - 10 }, { x: a.x - 3, y: a.y - 10 }, { x: a.x - 3, y: a.y - 20 }, { x: a.x + 3, y: a.y - 20 }, { x: a.x + 3, y: a.y - 10 }, { x: a.x + 8, y: a.y - 10 }], fill: d.style.color, solidHit: true }, ...(d.style.text ? [tx({ x: a.x, y: a.y - 24 }, d.style.text, d.style.color, { align: 'center', base: 'bottom' })] : [])] },

  { id: 'long', name: 'Long position', group: 'Measure', n: 1, ...position(1) },
  { id: 'short', name: 'Short position', group: 'Measure', n: 1, ...position(-1) },
  { id: 'measure', name: 'Price and time range', group: 'Measure', n: 2, prims: (d, P, [a, b]) => {
    const [p, q] = d.pts, c = q.p >= p.p ? P.up : P.down, i1 = Math.round(P.i(Math.min(p.t, q.t))), i2 = Math.round(P.i(Math.max(p.t, q.t)))
    let v = 0
    for (let i = Math.max(0, i1); i <= Math.min(P.bars.length - 1, i2); i++) v += P.bars[i].v
    const my = (a.y + b.y) / 2, mx = (a.x + b.x) / 2, up = b.y < a.y
    return [{ k: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], fill: alpha(c, 0.14), solidHit: true }, ln({ x: mx, y: a.y }, { x: mx, y: b.y }, d.style, c, 1, undefined), arrowHead({ x: mx, y: a.y }, { x: mx, y: b.y }, { ...d.style, color: c, width: 0 }), ln({ x: a.x, y: my }, { x: b.x, y: my }, d.style, c, 1, undefined),
      tx({ x: mx, y: b.y + (up ? -6 : 6) }, `${P.fmt(q.p - p.p)} (${pct(p.p, q.p)}) · ${barsBetween(P, p, q)} bars, ${span(q.t - p.t)}${v ? ` · vol ${compact(v)}` : ''}`, '#ffffff', { bg: c, align: 'center', base: up ? 'bottom' : 'top', size: 11 })]
  } },
  { id: 'avwap', name: 'Anchored VWAP', group: 'Measure', n: 1, prims: (d, P, [a]) => {
    const s = Math.max(0, Math.round(P.i(d.pts[0].t))), mk: XY[][] = [[], [], []]
    let pv = 0, vv = 0, pp = 0
    for (let i = s; i < P.bars.length; i++) { const b = P.bars[i], h = (b.h + b.l + b.c) / 3, w = b.v || 1e-9; pv += h * w; vv += w; pp += h * h * w; const m = pv / vv, sd = Math.sqrt(Math.max(0, pp / vv - m * m)), x = P.x(b.t); if (x > P.w + 20) break; if (x < -20) continue; mk[0].push({ x, y: P.y(m) }); mk[1].push({ x, y: P.y(m + sd) }); mk[2].push({ x, y: P.y(m - sd) }) }
    return [{ k: 'ell', c0: a, rx: 4, ry: 4, c: d.style.color, w: 1.5 }, { k: 'poly', pts: mk[0], c: d.style.color, w: d.style.width, open: true }, { k: 'poly', pts: mk[1], c: alpha(d.style.color, 0.45), w: 1, open: true }, { k: 'poly', pts: mk[2], c: alpha(d.style.color, 0.45), w: 1, open: true }]
  } },
  { id: 'frvp', name: 'Fixed range volume profile', group: 'Measure', n: 2, prims: (d, P, [a, b]) => {
    const i1 = Math.round(P.i(Math.min(d.pts[0].t, d.pts[1].t))), i2 = Math.round(P.i(Math.max(d.pts[0].t, d.pts[1].t))), pr = volumeProfile(P.bars, i1, i2, 48), L = Math.min(a.x, b.x), R = Math.max(a.x, b.x)
    if (!pr) return [ln(a, b, d.style)]
    const mx = Math.max(...pr.rows.map(r => r.up + r.dn)), W = Math.max(40, (R - L) * 0.7), out: Prim[] = [{ k: 'poly', pts: [{ x: L, y: P.y(pr.rows.at(-1)!.p2) }, { x: R, y: P.y(pr.rows.at(-1)!.p2) }, { x: R, y: P.y(pr.rows[0].p1) }, { x: L, y: P.y(pr.rows[0].p1) }], fill: alpha(C.gray, 0.06), solidHit: true }]
    for (const r of pr.rows) {
      const y1 = P.y(r.p2), y2 = P.y(r.p1), inVa = r.p2 > pr.val && r.p1 < pr.vah, u = (r.up / mx) * W, t = (r.dn / mx) * W, o = inVa ? 0.55 : 0.25, q = (x1: number, x2: number, c: string) => out.push({ k: 'poly', pts: [{ x: x1, y: y1 + 0.5 }, { x: x2, y: y1 + 0.5 }, { x: x2, y: y2 - 0.5 }, { x: x1, y: y2 - 0.5 }], fill: alpha(c, o) })
      q(L, L + u, P.up); q(L + u, L + u + t, P.down)
    }
    out.push(ln({ x: L, y: P.y(pr.poc) }, { x: R, y: P.y(pr.poc) }, d.style, C.red, 1.5, undefined), tx({ x: R + 4, y: P.y(pr.poc) }, `POC ${P.fmt(pr.poc)}`, C.red, { base: 'middle', size: 11 }))
    return out
  } },

  { id: 'xabcd', name: 'XABCD pattern', group: 'Patterns', n: 5, style: { fill: true }, prims: (d, P, xy) => { const o = wave(['X', 'A', 'B', 'C', 'D'], true)(d, P, xy), p = d.pts; const r = (k: number, j: number, s: string) => o.push(ln(xy[k], xy[j], d.style, alpha(d.style.color, 0.5), 1, [3, 3]), tx(mid(xy[k], xy[j]), s, d.style.color, { align: 'center', base: 'middle', size: 11, bg: alphaBg(P.bg) })); if (xy.length > 2) r(0, 2, ratio(p[0], p[1], p[2])); if (xy.length > 3) r(1, 3, ratio(p[1], p[2], p[3])); if (xy.length > 4) { r(2, 4, ratio(p[2], p[3], p[4])); r(0, 4, (Math.abs(p[4].p - p[1].p) / (Math.abs(p[1].p - p[0].p) || 1)).toFixed(3)) } return o } },
  { id: 'abcd', name: 'ABCD pattern', group: 'Patterns', n: 4, prims: (d, P, xy) => { const o = wave(['A', 'B', 'C', 'D'])(d, P, xy), p = d.pts; if (xy.length > 2) o.push(ln(xy[0], xy[2], d.style, alpha(d.style.color, 0.5), 1, [3, 3]), tx(mid(xy[0], xy[2]), ratio(p[0], p[1], p[2]), d.style.color, { align: 'center', base: 'middle', size: 11, bg: alphaBg(P.bg) })); if (xy.length > 3) o.push(ln(xy[1], xy[3], d.style, alpha(d.style.color, 0.5), 1, [3, 3]), tx(mid(xy[1], xy[3]), ratio(p[1], p[2], p[3]), d.style.color, { align: 'center', base: 'middle', size: 11, bg: alphaBg(P.bg) })); return o } },
  { id: 'hs', name: 'Head and shoulders', group: 'Patterns', n: 7, prims: (d, P, xy) => { const o = wave(['', 'Left shoulder', '', 'Head', '', 'Right shoulder', ''])(d, P, xy); if (xy.length > 4) o.push(ln(...extend(xy[2], xy[4], P, false, false), d.style, d.style.color, 1, [5, 4])); return o } },
  { id: 'elliott5', name: 'Elliott impulse (1-5)', group: 'Patterns', n: 6, prims: wave(['0', '1', '2', '3', '4', '5']) },
  { id: 'elliott3', name: 'Elliott correction (ABC)', group: 'Patterns', n: 4, prims: wave(['0', 'A', 'B', 'C']) },
  { id: 'cycles', name: 'Cyclic lines', group: 'Patterns', n: 2, prims: (d, P, [a, b]) => { const u = Math.abs(b.x - a.x), out: Prim[] = []; if (u < 3) return [ln(a, b, d.style)]; for (let x = a.x + Math.max(0, Math.ceil((-20 - a.x) / u)) * u, k = 0; x < P.w + 20 && k < 2000; x += u, k++) out.push(ln({ x, y: P.top }, { x, y: P.top + P.h }, d.style)); return out } },
]
export const toolById = new Map(TOOLS.map(t => [t.id, t]))
export const DEFAULT_STYLE: DrawStyle = { color: C.blue, width: 1.5, dash: 0, fill: false }

export function compact(v: number): string {
  const a = Math.abs(v)
  return a >= 1e12 ? `${(v / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e4 ? `${(v / 1e3).toFixed(1)}K` : a >= 100 ? v.toFixed(0) : a >= 1 ? v.toFixed(2) : a === 0 ? '0' : String(+v.toPrecision(3))
}

const segDist = (p: XY, a: XY, b: XY) => { const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) }
const inside = (p: XY, q: XY[]) => { let r = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i].y > p.y !== q[j].y > p.y && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) r = !r; return r }
/** Is the pointer on this drawing? Filled areas only count once it is selected, so they never block panning. */
export function hit(ps: Prim[], p: XY, selected: boolean, tol = 6): boolean {
  for (const q of ps) {
    if (q.k === 'line') { if (!q.ghost && segDist(p, q.a, q.b) < tol + q.w / 2) return true }
    else if (q.k === 'poly') {
      const n = q.pts.length
      if (q.c) for (let i = 1; i < n + (q.open ? 0 : 1); i++) if (segDist(p, q.pts[i - 1], q.pts[i % n]) < tol + (q.w ?? 1) / 2) return true
      if (q.fill && (selected || q.solidHit) && inside(p, q.pts)) return true
    } else if (q.k === 'ell') { const d = Math.hypot((p.x - q.c0.x) / (q.rx || 1), (p.y - q.c0.y) / (q.ry || 1)); if (Math.abs(d - 1) * Math.min(q.rx, q.ry) < tol || ((selected || q.rx < 8) && d < 1)) return true }
    else { const z = q.size ?? 12, w = q.text.length * z * 0.58 + 6, x = q.at.x - (q.align === 'center' ? w / 2 : q.align === 'right' ? w : 0), y = q.at.y - (q.base === 'middle' ? z * 0.7 : q.base === 'bottom' ? z * 1.3 : 0); if (p.x >= x - 3 && p.x <= x + w && p.y >= y - 2 && p.y <= y + z * 1.4) return true }
  }
  return false
}

export function paint(g: CanvasRenderingContext2D, ps: Prim[], font: string) {
  for (const q of ps) {
    if (q.k === 'line') {
      g.strokeStyle = q.c; g.lineWidth = q.w; g.setLineDash(q.dash ?? [])
      g.beginPath(); g.moveTo(q.a.x, q.a.y); g.lineTo(q.b.x, q.b.y); g.stroke()
    } else if (q.k === 'poly') {
      if (!q.pts.length) continue
      g.beginPath()
      q.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)))
      if (!q.open) g.closePath()
      if (q.fill) { g.fillStyle = q.fill; g.fill() }
      if (q.c) { g.strokeStyle = q.c; g.lineWidth = q.w ?? 1; g.setLineDash(q.dash ?? []); g.lineJoin = g.lineCap = 'round'; g.stroke(); g.lineCap = 'butt' }
    } else if (q.k === 'ell') {
      g.beginPath(); g.ellipse(q.c0.x, q.c0.y, q.rx, q.ry, 0, 0, Math.PI * 2)
      if (q.fill) { g.fillStyle = q.fill; g.fill() }
      if (q.c) { g.strokeStyle = q.c; g.lineWidth = q.w ?? 1; g.setLineDash([]); g.stroke() }
    } else {
      const z = q.size ?? 12
      g.font = `${q.bold ? '600 ' : ''}${z}px ${font}`
      g.textAlign = q.align ?? 'left'
      g.textBaseline = q.base ?? 'alphabetic'
      if (q.bg) { const w = g.measureText(q.text).width + 10, h = z + 7, x = q.at.x - (q.align === 'center' ? w / 2 : q.align === 'right' ? w - 5 : 5), y = q.at.y - (q.base === 'middle' ? h / 2 : q.base === 'bottom' ? h - 3 : 3); g.fillStyle = q.bg; g.beginPath(); g.roundRect(x, y, w, h, 3); g.fill() }
      g.fillStyle = q.c
      g.fillText(q.text, q.at.x, q.at.y)
    }
  }
  g.setLineDash([])
}
