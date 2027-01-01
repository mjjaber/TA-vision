/**
 * Automated analysis: everything a chartist would mark up by hand, derived from price alone.
 * All detectors only use information available at the bar they report on (`confirmed` index),
 * so nothing here repaints into the past without saying so.
 */
import * as ta from './ta'
import type { Arr, Bar, Dir } from './types'

export interface Pivot {
  i: number
  p: number
  /** 1 = swing high, -1 = swing low */
  k: 1 | -1
  /** Bar at which the pivot became known. */
  conf: number
}

export function pivots(h: Arr, l: Arr, left: number, right = left): Pivot[] {
  const out: Pivot[] = []
  const n = h.length
  for (let i = left; i < n - right; i++) {
    let hi = true, lo = true
    for (let j = i - left; j <= i + right && (hi || lo); j++) {
      if (j === i) continue
      // Ties go to the earliest bar so that flat tops yield one pivot.
      if (j < i ? h[j] >= h[i] : h[j] > h[i]) hi = false
      if (j < i ? l[j] <= l[i] : l[j] < l[i]) lo = false
    }
    if (hi) out.push({ i, p: h[i], k: 1, conf: i + right })
    if (lo) out.push({ i, p: l[i], k: -1, conf: i + right })
  }
  return out
}

/** Alternating swings that reverse by at least `mult` ATRs. The final leg is still forming. */
export function zigzag(h: Arr, l: Arr, c: Arr, mult = 3, atrLen = 14): { pts: Pivot[]; forming: Pivot | null } {
  const a = ta.atr(h, l, c, atrLen)
  const pts: Pivot[] = []
  const n = h.length
  const s = ta.firstValid(a)
  if (s >= n) return { pts, forming: null }
  let dir: Dir = 0
  let hi = s, lo = s
  for (let i = s + 1; i < n; i++) {
    const th = mult * a[i]
    if (dir >= 0 && h[i] > h[hi]) hi = i
    if (dir <= 0 && l[i] < l[lo]) lo = i
    if (dir === 0) {
      if (h[hi] - l[i] >= th && hi < i) { pts.push({ i: hi, p: h[hi], k: 1, conf: i }); dir = -1; lo = i }
      else if (h[i] - l[lo] >= th && lo < i) { pts.push({ i: lo, p: l[lo], k: -1, conf: i }); dir = 1; hi = i }
    } else if (dir === 1) {
      if (hi !== i && h[hi] - l[i] >= th) { pts.push({ i: hi, p: h[hi], k: 1, conf: i }); dir = -1; lo = i }
    } else if (lo !== i && h[i] - l[lo] >= th) { pts.push({ i: lo, p: l[lo], k: -1, conf: i }); dir = 1; hi = i }
  }
  const forming: Pivot | null = dir === 1 ? { i: hi, p: h[hi], k: 1, conf: n - 1 } : dir === -1 ? { i: lo, p: l[lo], k: -1, conf: n - 1 } : null
  return { pts, forming }
}

/* ------------------------------------------------------------ support / resistance */

export interface Level { p: number; lo: number; hi: number; touches: number; score: number; first: number; last: number; kind: 'support' | 'resistance' }

export function levels(h: Arr, l: Arr, c: Arr, v: Arr, opt: { strength?: number; max?: number; tol?: number; lookback?: number } = {}): Level[] {
  const n = c.length
  const { strength = 5, max = 8, tol = 0.6, lookback = 600 } = opt
  const s = Math.max(0, n - lookback)
  const atrv = ta.atr(h, l, c, 14)
  const width = (ta.last(atrv) || 0) * tol
  if (!width) return []
  const vol = ta.sma(v, 20)
  const pv = pivots(h, l, strength).filter(p => p.i >= s).sort((a, b) => a.p - b.p)
  const groups: Pivot[][] = []
  for (const p of pv) {
    const g = groups[groups.length - 1]
    if (g && p.p - g[0].p <= width * 2) g.push(p)
    else groups.push([p])
  }
  const price = c[n - 1]
  return groups
    .filter(g => g.length >= 2)
    .map(g => {
      let w = 0, wp = 0
      for (const p of g) {
        const recency = 0.4 + 0.6 * ((p.i - s) / Math.max(1, n - s))
        const volume = Math.min(2.5, v[p.i] / (vol[p.i] || v[p.i] || 1)) || 1
        const k = recency * (0.6 + 0.4 * volume)
        w += k
        wp += k * p.p
      }
      const p = wp / w
      const idx = g.map(x => x.i)
      return {
        p, lo: Math.min(p - width * 0.25, g[0].p), hi: Math.max(p + width * 0.25, g[g.length - 1].p),
        touches: g.length, score: w, first: Math.min(...idx), last: Math.max(...idx),
        kind: (p < price ? 'support' : 'resistance') as Level['kind'],
      }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .sort((a, b) => b.p - a.p)
}

/* ------------------------------------------------------------ trendlines */

export interface TrendLine { i1: number; p1: number; i2: number; p2: number; touches: number; kind: 'support' | 'resistance'; score: number; broken: number | null }
export const lineAt = (t: { i1: number; p1: number; i2: number; p2: number }, i: number) => t.p1 + ((t.p2 - t.p1) * (i - t.i1)) / (t.i2 - t.i1)

export function trendlines(h: Arr, l: Arr, c: Arr, opt: { strength?: number; perSide?: number; lookback?: number } = {}): TrendLine[] {
  const { strength = 5, perSide = 2, lookback = 400 } = opt
  const n = c.length
  const a = ta.atr(h, l, c, 14)
  const now = n - 1
  const out: TrendLine[] = []
  const all = pivots(h, l, strength).filter(p => p.i >= n - lookback)
  for (const side of [1, -1] as const) {
    const pv = all.filter(p => p.k === side).slice(-22)
    const cands: TrendLine[] = []
    for (let x = 0; x < pv.length - 1; x++) {
      for (let y = x + 1; y < pv.length; y++) {
        const p = pv[x], q = pv[y]
        if (q.i - p.i < strength * 2) continue
        const line = { i1: p.i, p1: p.p, i2: q.i, p2: q.p }
        // Flat lines are support/resistance levels, which have their own detector.
        let touches = 0, broken: number | null = null, ok = true
        for (const r of pv) if (r.i >= p.i && Math.abs(r.p - lineAt(line, r.i)) < 0.35 * (a[r.i] || a[now])) touches++
        for (let i = p.i + 1; i <= now; i++) {
          const over = side * (c[i] - lineAt(line, i))
          if (over > 0.35 * (a[i] || 0)) {
            if (i <= q.i) { ok = false; break }
            broken = i
            break
          }
        }
        if (!ok || touches < 2) continue
        if (broken !== null && now - broken > 30) continue
        const span = (q.i - p.i) / lookback
        const fresh = 1 - (now - q.i) / lookback
        const dist = Math.abs(c[now] - lineAt(line, now)) / (a[now] || 1)
        if (dist > 12) continue
        cands.push({ ...line, touches, broken, kind: side === 1 ? 'resistance' : 'support', score: touches * 1.5 + span * 3 + fresh * 2 - dist * 0.15 - (broken !== null ? 1 : 0) })
      }
    }
    cands.sort((p, q) => q.score - p.score)
    const kept: TrendLine[] = []
    for (const t of cands) {
      if (kept.length >= perSide) break
      const dup = kept.some(k => Math.abs(lineAt(k, now) - lineAt(t, now)) < 1.2 * a[now] && Math.abs(lineAt(k, now - 50) - lineAt(t, now - 50)) < 2 * a[now])
      if (!dup) kept.push(t)
    }
    out.push(...kept)
  }
  return out
}

/* ------------------------------------------------------------ chart patterns */

export interface ChartPattern {
  name: string
  bias: Dir
  status: 'forming' | 'confirmed' | 'target' | 'failed'
  i1: number
  i2: number
  /** Outline to draw. */
  path: { i: number; p: number }[]
  lines: { i1: number; p1: number; i2: number; p2: number }[]
  breakAt: number | null
  target: number | null
  stop: number | null
}

interface Resolve { dir: 1 | -1; level: (i: number) => number; target: number; stop: number }

/** Follow price after a pattern completes: break of the trigger level, then target or stop. */
function resolve(c: Arr, h: Arr, l: Arr, from: number, maxWait: number, opts: Resolve[]) {
  const n = c.length
  for (let i = from; i < n && i < from + maxWait; i++) {
    for (const o of opts) {
      if (o.dir * (c[i] - o.level(i)) > 0 && o.dir * (c[i] - c[i - 1]) >= 0) {
        for (let j = i + 1; j < n; j++) {
          if (o.dir === 1 ? l[j] <= o.stop : h[j] >= o.stop) return { status: 'failed' as const, at: i, o }
          if (o.dir === 1 ? h[j] >= o.target : l[j] <= o.target) return { status: 'target' as const, at: i, o }
        }
        return { status: 'confirmed' as const, at: i, o }
      }
      if (opts.length === 1 && o.dir * (o.stop - c[i]) > 0) return null
    }
  }
  return n - from < maxWait ? { status: 'forming' as const, at: null, o: opts[0] } : null
}

/**
 * `all` keeps every reading. Without it, overlapping readings are thinned out afterwards, which is right for looking at
 * a chart but uses later bars, so a test on past prices must not do it.
 */
export function chartPatterns(h: Arr, l: Arr, c: Arr, opt: { sens?: number; lookback?: number; all?: boolean } = {}): ChartPattern[] {
  const { sens = 2.5, lookback = 1500, all = false } = opt
  const n = c.length
  const a = ta.atr(h, l, c, 14)
  const { pts, forming } = zigzag(h, l, c, sens)
  // A swing that is still forming may move, so a test on past prices only takes finished ones.
  const z = forming && !all ? [...pts, forming] : pts
  const out: ChartPattern[] = []
  const push = (name: string, seq: Pivot[], lines: ChartPattern['lines'], opts: Resolve[], bias: Dir, wait?: number) => {
    const e = seq[seq.length - 1]
    const span = e.i - seq[0].i
    const r = resolve(c, h, l, Math.max(e.i + 1, !all && e.conf === n - 1 ? e.i + 1 : e.conf), wait ?? Math.max(20, span), opts)
    if (!r && e.i + 1 < n) return
    const o = r?.o ?? opts[0]
    out.push({
      name, bias: r?.at != null ? o.dir : bias, status: r?.status ?? 'forming', i1: seq[0].i, i2: r?.at ?? Math.min(n - 1, e.i + 1),
      path: seq.map(s => ({ i: s.i, p: s.p })), lines, breakAt: r?.at ?? null,
      target: r?.at != null || opts.length === 1 ? o.target : null, stop: r?.at != null || opts.length === 1 ? o.stop : null,
    })
  }

  for (let k = 0; k < z.length; k++) {
    if (z[k].i < n - lookback) continue
    const at = a[z[k].i]
    const near = (x: number, y: number, m = 0.9) => Math.abs(x - y) < m * at

    // Head and shoulders: S-L-H-L-S
    const p5 = z.slice(k - 4, k + 1)
    if (k >= 4) {
      const [s1, n1, hd, n2, s2] = p5
      const d = s1.k
      if (d * (hd.p - s1.p) > 0.8 * at && d * (hd.p - s2.p) > 0.8 * at && near(s1.p, s2.p, 2) && near(n1.p, n2.p, 2) && d * (s1.p - n1.p) > at && d * (s2.p - n2.p) > at) {
        const neck = { i1: n1.i, p1: n1.p, i2: n2.i, p2: n2.p }
        const height = Math.abs(hd.p - lineAt(neck, hd.i))
        const brk = lineAt(neck, s2.i)
        const sym = (hd.i - s1.i) / Math.max(1, s2.i - hd.i)
        if (sym > 0.33 && sym < 3) {
          push(d === 1 ? 'Head and shoulders' : 'Inverse head and shoulders', p5,
            [{ i1: s1.i, p1: lineAt(neck, s1.i), i2: s2.i + Math.round((s2.i - n2.i) * 0.8), p2: lineAt(neck, s2.i + Math.round((s2.i - n2.i) * 0.8)) }],
            [{ dir: (-d) as 1 | -1, level: i => lineAt(neck, i), target: brk - d * height, stop: s2.p }], (-d) as Dir)
          continue
        }
      }
      // Triple top / bottom
      if (near(s1.p, hd.p) && near(hd.p, s2.p) && near(s1.p, s2.p) && near(n1.p, n2.p, 1.8) && d * (s1.p - n1.p) > 2 * at) {
        const level = d === 1 ? Math.min(n1.p, n2.p) : Math.max(n1.p, n2.p)
        const top = (s1.p + hd.p + s2.p) / 3
        push(d === 1 ? 'Triple top' : 'Triple bottom', p5, [{ i1: n1.i, p1: level, i2: s2.i, p2: level }],
          [{ dir: (-d) as 1 | -1, level: () => level, target: level - (top - level), stop: d === 1 ? Math.max(s1.p, hd.p, s2.p) + 0.2 * at : Math.min(s1.p, hd.p, s2.p) - 0.2 * at }], (-d) as Dir)
        continue
      }
    }

    // Double top / bottom, which must follow a move in the same direction
    if (k >= 3) {
      const [p0, a1, m, a2] = z.slice(k - 3, k + 1)
      const d = a1.k
      const height = d * (a1.p - m.p)
      if (near(a1.p, a2.p, 0.7) && height > 2.5 * at && d * (a1.p - p0.p) > height * 1.1 && a2.i - a1.i >= 6) {
        const top = (a1.p + a2.p) / 2
        push(d === 1 ? 'Double top' : 'Double bottom', [a1, m, a2], [{ i1: a1.i, p1: m.p, i2: a2.i, p2: m.p }],
          [{ dir: (-d) as 1 | -1, level: () => m.p, target: m.p - (top - m.p), stop: d === 1 ? Math.max(a1.p, a2.p) + 0.2 * at : Math.min(a1.p, a2.p) - 0.2 * at }], (-d) as Dir)
        continue
      }
    }

    // Converging / parallel structures from the last three highs and lows
    if (k >= 4) {
      const seq = z.slice(k - 4, k + 1)
      const hs = seq.filter(p => p.k === 1), ls = seq.filter(p => p.k === -1)
      const line = (q: Pivot[]) => ({ i1: q[0].i, p1: q[0].p, i2: q[q.length - 1].i, p2: q[q.length - 1].p })
      const up = line(hs), dn = line(ls)
      const span = seq[4].i - seq[0].i
      if (span < 12) continue
      const midOk = (q: Pivot[], ln: typeof up) => q.length < 3 || Math.abs(q[1].p - lineAt(ln, q[1].i)) < 0.9 * at
      if (!midOk(hs, up) || !midOk(ls, dn)) continue
      const wStart = lineAt(up, seq[0].i) - lineAt(dn, seq[0].i)
      const wEnd = lineAt(up, seq[4].i) - lineAt(dn, seq[4].i)
      if (wEnd <= 0 || wStart <= 0) continue
      // Slope in ATRs over the whole structure
      const su = (lineAt(up, seq[4].i) - lineAt(up, seq[0].i)) / at
      const sd = (lineAt(dn, seq[4].i) - lineAt(dn, seq[0].i)) / at
      const flat = 0.9
      const conv = wEnd < wStart * 0.72
      const par = wEnd > wStart * 0.78 && wEnd < wStart * 1.28
      let name = '', bias: Dir = 0
      if (conv && Math.abs(su) < flat && sd > flat) { name = 'Ascending triangle'; bias = 1 }
      else if (conv && Math.abs(sd) < flat && su < -flat) { name = 'Descending triangle'; bias = -1 }
      else if (conv && su < -flat && sd > flat) { name = 'Symmetrical triangle' }
      else if (conv && su > flat && sd > flat) { name = 'Rising wedge'; bias = -1 }
      else if (conv && su < -flat && sd < -flat) { name = 'Falling wedge'; bias = 1 }
      else if (par && Math.abs(su) < flat && Math.abs(sd) < flat) { name = 'Rectangle' }
      else if (par) {
        // A flag is a shallow counter-move after a steep pole
        const pole = k >= 5 ? z[k - 5] : null
        const start = seq[0]
        const poleMove = pole ? (start.p - pole.p) / at : 0
        const poleBars = pole ? start.i - pole.i : 1
        if (pole && Math.abs(poleMove) > 5 && Math.abs(poleMove) / poleBars > 0.35 && Math.sign(su) === -Math.sign(poleMove) && wStart < Math.abs(start.p - pole.p) * 0.6) {
          name = poleMove > 0 ? 'Bull flag' : 'Bear flag'
          bias = Math.sign(poleMove) as Dir
        } else name = su > 0 ? 'Ascending channel' : 'Descending channel'
      }
      if (!name) continue
      const ext = Math.round(span * 0.25)
      const end = seq[4].i + ext
      const mk = (ln: typeof up) => ({ i1: seq[0].i, p1: lineAt(ln, seq[0].i), i2: end, p2: lineAt(ln, end) })
      const e = seq[4].i
      const opts: Resolve[] = [
        { dir: 1, level: i => lineAt(up, i), target: lineAt(up, e) + wStart, stop: lineAt(dn, e) },
        { dir: -1, level: i => lineAt(dn, i), target: lineAt(dn, e) - wStart, stop: lineAt(up, e) },
      ]
      push(name, seq, [mk(up), mk(dn)], opts, bias, Math.max(10, Math.round(span * 0.6)))
    }
  }
  if (all) return out
  // Keep the strongest reading when several patterns share the same bars.
  const rank = (p: ChartPattern) => (/shoulders/.test(p.name) ? 5 : /Triple/.test(p.name) ? 4 : /Double/.test(p.name) ? 3.5 : /flag/.test(p.name) ? 3 : /channel|Rectangle/.test(p.name) ? 1 : 2)
  const kept: ChartPattern[] = []
  for (const p of [...out].sort((x, y) => rank(y) - rank(x) || y.i2 - x.i2)) {
    const overlap = kept.some(q => Math.min(p.path[p.path.length - 1].i, q.path[q.path.length - 1].i) - Math.max(p.i1, q.i1) > 0.35 * Math.min(p.path[p.path.length - 1].i - p.i1, q.path[q.path.length - 1].i - q.i1))
    if (!overlap) kept.push(p)
  }
  return kept.sort((x, y) => x.i1 - y.i1)
}

/* ------------------------------------------------------------ candlestick patterns */

export interface CandleHit { i: number; name: string; short: string; bias: Dir }

export function candlePatterns(bars: Bar[], startAt = 0): CandleHit[] {
  const n = bars.length
  const out: CandleHit[] = []
  const o = ta.from(bars, b => b.o), h = ta.from(bars, b => b.h), l = ta.from(bars, b => b.l), c = ta.from(bars, b => b.c)
  const body = ta.map(c, (x, i) => Math.abs(x - o[i]))
  const avgBody = ta.sma(body, 14)
  const a = ta.atr(h, l, c, 14)
  const trendMa = ta.sma(c, 20)
  const near = (x: number, y: number, t: number) => Math.abs(x - y) <= t
  for (let i = Math.max(21, startAt); i < n; i++) {
    const at = a[i - 1]
    if (!at) continue
    const B = (k: number) => body[i - k]
    const R = (k: number) => h[i - k] - l[i - k]
    const up = (k: number) => c[i - k] > o[i - k]
    const dn = (k: number) => c[i - k] < o[i - k]
    const big = (k: number) => B(k) > 1.1 * avgBody[i - k] && B(k) > 0.5 * R(k)
    const small = (k: number) => B(k) < 0.6 * avgBody[i - k]
    const top = (k: number) => Math.max(o[i - k], c[i - k])
    const bot = (k: number) => Math.min(o[i - k], c[i - k])
    const uw = (k: number) => h[i - k] - top(k)
    const lw = (k: number) => bot(k) - l[i - k]
    const mid = (k: number) => (o[i - k] + c[i - k]) / 2
    // Prior trend, measured before the pattern's own bars
    const tr = (k: number): Dir => (c[i - k] < trendMa[i - k] && c[i - k] < c[i - k - 4] ? -1 : c[i - k] > trendMa[i - k] && c[i - k] > c[i - k - 4] ? 1 : 0)
    const add = (name: string, short: string, bias: Dir) => out.push({ i, name, short, bias })
    const r0 = R(0)
    if (r0 <= 0) continue
    const doji = B(0) <= 0.08 * r0 && r0 > 0.3 * at

    // Three-bar formations first: they contain the smaller ones
    if (tr(3) === -1 && dn(2) && big(2) && small(1) && top(1) < mid(2) && up(0) && c[i] > mid(2)) { add(B(1) < 0.08 * R(1) ? 'Morning doji star' : 'Morning star', 'MS', 1); continue }
    if (tr(3) === 1 && up(2) && big(2) && small(1) && bot(1) > mid(2) && dn(0) && c[i] < mid(2)) { add(B(1) < 0.08 * R(1) ? 'Evening doji star' : 'Evening star', 'ES', -1); continue }
    if (up(0) && up(1) && up(2) && big(0) && big(1) && big(2) && c[i] > c[i - 1] && c[i - 1] > c[i - 2] && o[i] < c[i - 1] && o[i - 1] < c[i - 2] && uw(0) < 0.3 * B(0) && tr(3) !== 1) { add('Three white soldiers', '3WS', 1); continue }
    if (dn(0) && dn(1) && dn(2) && big(0) && big(1) && big(2) && c[i] < c[i - 1] && c[i - 1] < c[i - 2] && o[i] > c[i - 1] && o[i - 1] > c[i - 2] && lw(0) < 0.3 * B(0) && tr(3) !== -1) { add('Three black crows', '3BC', -1); continue }
    if (dn(2) && big(2) && up(1) && top(1) < top(2) && bot(1) > bot(2) && up(0) && c[i] > top(2) && tr(3) === -1) { add('Three inside up', '3IU', 1); continue }
    if (up(2) && big(2) && dn(1) && top(1) < top(2) && bot(1) > bot(2) && dn(0) && c[i] < bot(2) && tr(3) === 1) { add('Three inside down', '3ID', -1); continue }

    // Two-bar
    const minGap = 0.02 * at
    if (tr(1) === -1 && dn(1) && up(0) && c[i] >= o[i - 1] + minGap && o[i] <= c[i - 1] + minGap && B(0) > B(1) * 1.05 && B(0) > avgBody[i]) { add('Bullish engulfing', 'BE', 1); continue }
    if (tr(1) === 1 && up(1) && dn(0) && c[i] <= o[i - 1] - minGap && o[i] >= c[i - 1] - minGap && B(0) > B(1) * 1.05 && B(0) > avgBody[i]) { add('Bearish engulfing', 'BE', -1); continue }
    if (tr(1) === -1 && dn(1) && big(1) && up(0) && o[i] <= c[i - 1] && c[i] > mid(1) && c[i] < o[i - 1]) { add('Piercing line', 'PL', 1); continue }
    if (tr(1) === 1 && up(1) && big(1) && dn(0) && o[i] >= c[i - 1] && c[i] < mid(1) && c[i] > o[i - 1]) { add('Dark cloud cover', 'DC', -1); continue }
    if (tr(1) === -1 && dn(1) && big(1) && B(0) < 0.5 * B(1) && top(0) < o[i - 1] && bot(0) > c[i - 1]) { add(doji ? 'Bullish harami cross' : 'Bullish harami', 'BH', 1); continue }
    if (tr(1) === 1 && up(1) && big(1) && B(0) < 0.5 * B(1) && top(0) < c[i - 1] && bot(0) > o[i - 1]) { add(doji ? 'Bearish harami cross' : 'Bearish harami', 'BH', -1); continue }
    if (tr(1) === -1 && near(l[i], l[i - 1], 0.04 * at) && dn(1) && up(0) && lw(0) > 0.3 * r0) { add('Tweezer bottom', 'TB', 1); continue }
    if (tr(1) === 1 && near(h[i], h[i - 1], 0.04 * at) && up(1) && dn(0) && uw(0) > 0.3 * r0) { add('Tweezer top', 'TT', -1); continue }

    // One-bar
    if (doji && lw(0) > 0.7 * r0) { add('Dragonfly doji', 'DD', tr(1) === -1 ? 1 : 0); continue }
    if (doji && uw(0) > 0.7 * r0) { add('Gravestone doji', 'GD', tr(1) === 1 ? -1 : 0); continue }
    if (r0 > 0.7 * at && lw(0) > 2 * B(0) && uw(0) < 0.15 * r0 && B(0) > 0.08 * r0) {
      if (tr(1) === -1) { add('Hammer', 'H', 1); continue }
      if (tr(1) === 1) { add('Hanging man', 'HM', -1); continue }
    }
    if (r0 > 0.7 * at && uw(0) > 2 * B(0) && lw(0) < 0.15 * r0 && B(0) > 0.08 * r0) {
      if (tr(1) === 1) { add('Shooting star', 'SS', -1); continue }
      if (tr(1) === -1) { add('Inverted hammer', 'IH', 1); continue }
    }
    if (B(0) > 0.94 * r0 && r0 > 1.3 * at) { add(up(0) ? 'Bullish marubozu' : 'Bearish marubozu', 'MZ', up(0) ? 1 : -1); continue }
    if (doji) { add('Doji', 'D', 0); continue }
    if (h[i] < h[i - 1] && l[i] > l[i - 1] && R(1) > 1.4 * at) add('Inside bar', 'IB', 0)
  }
  return out
}

/* ------------------------------------------------------------ divergences */

export interface Divergence { i1: number; i2: number; conf: number; p1: number; p2: number; o1: number; o2: number; bias: Dir; hidden: boolean; osc: string }

export function divergences(h: Arr, l: Arr, osc: Arr, name: string, opt: { strength?: number; maxGap?: number; hidden?: boolean } = {}): Divergence[] {
  const { strength = 5, maxGap = 60, hidden = true } = opt
  const out: Divergence[] = []
  const pv = pivots(h, l, strength)
  for (const k of [1, -1] as const) {
    const q = pv.filter(p => p.k === k)
    for (let x = 1; x < q.length; x++) {
      const b = q[x]
      for (let y = x - 1; y >= Math.max(0, x - 2); y--) {
        const a = q[y]
        const gap = b.i - a.i
        if (gap > maxGap || gap < strength) continue
        // Oscillator extreme within a bar or two of the price pivot
        const ex = (i: number) => { let m = osc[i]; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < osc.length && k * (osc[j] - m) > 0) m = osc[j]; return m }
        const oa = ex(a.i), ob = ex(b.i)
        if (Number.isNaN(oa) || Number.isNaN(ob)) continue
        // The oscillator must not have poked through the line between the two pivots
        let clean = true
        for (let j = a.i + 3; j < b.i - 2; j++) {
          if (k * (osc[j] - (oa + ((ob - oa) * (j - a.i)) / gap)) > Math.abs(oa - ob) * 0.35 + 1e-12) { clean = false; break }
        }
        if (!clean) continue
        const dp = k * (b.p - a.p), dosc = k * (ob - oa)
        if (dp > 0 && dosc < 0) { out.push({ i1: a.i, i2: b.i, conf: b.conf, p1: a.p, p2: b.p, o1: oa, o2: ob, bias: (-k) as Dir, hidden: false, osc: name }); break }
        if (hidden && dp < 0 && dosc > 0) { out.push({ i1: a.i, i2: b.i, conf: b.conf, p1: a.p, p2: b.p, o1: oa, o2: ob, bias: k as Dir, hidden: true, osc: name }); break }
      }
    }
  }
  return out.sort((a, b) => a.i2 - b.i2)
}

/* ------------------------------------------------------------ market structure / smart money */

export interface StructureBreak { i: number; from: number; p: number; dir: 1 | -1; type: 'BOS' | 'CHoCH' }
export interface OrderBlock { i: number; hi: number; lo: number; dir: 1 | -1; born: number; mitigated: number | null }
export interface Gap { i: number; hi: number; lo: number; dir: 1 | -1; filled: number | null }
export interface Sweep { i: number; from: number; p: number; dir: 1 | -1 }

export function marketStructure(bars: Bar[], len = 5) {
  const n = bars.length
  const o = ta.from(bars, b => b.o), h = ta.from(bars, b => b.h), l = ta.from(bars, b => b.l), c = ta.from(bars, b => b.c)
  const a = ta.atr(h, l, c, 14)
  const byConf = new Map<number, Pivot[]>()
  for (const p of pivots(h, l, len)) byConf.set(p.conf, [...(byConf.get(p.conf) ?? []), p])
  const breaks: StructureBreak[] = [], blocks: OrderBlock[] = [], sweeps: Sweep[] = []
  const swings: (Pivot & { label: string })[] = []
  let sh: Pivot | null = null, sl: Pivot | null = null
  let shUsed = true, slUsed = true, trend: Dir = 0
  let prevH = NaN, prevL = NaN
  const addBlock = (i: number, from: number, dir: 1 | -1) => {
    // Last opposite candle before the move that broke structure
    for (let j = i - 1; j >= Math.max(from, i - 40); j--) {
      if (dir === 1 ? c[j] < o[j] : c[j] > o[j]) {
        if (h[j] - l[j] < 3 * (a[j] || Infinity)) blocks.push({ i: j, hi: h[j], lo: l[j], dir, born: i, mitigated: null })
        return
      }
    }
  }
  for (let i = 0; i < n; i++) {
    for (const p of byConf.get(i) ?? []) {
      if (p.k === 1) { swings.push({ ...p, label: Number.isNaN(prevH) ? 'H' : p.p > prevH ? 'HH' : 'LH' }); prevH = p.p; sh = p; shUsed = false }
      else { swings.push({ ...p, label: Number.isNaN(prevL) ? 'L' : p.p < prevL ? 'LL' : 'HL' }); prevL = p.p; sl = p; slUsed = false }
    }
    if (sh && !shUsed) {
      if (c[i] > sh.p) { breaks.push({ i, from: sh.i, p: sh.p, dir: 1, type: trend === -1 ? 'CHoCH' : 'BOS' }); shUsed = true; trend = 1; addBlock(i, sh.i, 1) }
      else if (h[i] > sh.p && i > sh.conf) sweeps.push({ i, from: sh.i, p: sh.p, dir: -1 })
    }
    if (sl && !slUsed) {
      if (c[i] < sl.p) { breaks.push({ i, from: sl.i, p: sl.p, dir: -1, type: trend === 1 ? 'CHoCH' : 'BOS' }); slUsed = true; trend = -1; addBlock(i, sl.i, -1) }
      else if (l[i] < sl.p && i > sl.conf) sweeps.push({ i, from: sl.i, p: sl.p, dir: 1 })
    }
  }
  for (const b of blocks) {
    for (let j = b.born + 1; j < n; j++) if (b.dir === 1 ? c[j] < b.lo : c[j] > b.hi) { b.mitigated = j; break }
  }
  return { breaks, blocks, sweeps, swings, trend }
}

/** Three-candle imbalances that are at least `minAtr` ATRs tall. */
export function fairValueGaps(h: Arr, l: Arr, c: Arr, minAtr = 0.25): Gap[] {
  const a = ta.atr(h, l, c, 14)
  const out: Gap[] = []
  const n = h.length
  for (let i = 2; i < n; i++) {
    const min = minAtr * (a[i] || Infinity)
    let g: Gap | null = null
    if (l[i] - h[i - 2] > min) g = { i: i - 1, lo: h[i - 2], hi: l[i], dir: 1, filled: null }
    else if (l[i - 2] - h[i] > min) g = { i: i - 1, lo: h[i], hi: l[i - 2], dir: -1, filled: null }
    if (!g) continue
    for (let j = i + 1; j < n; j++) if (g.dir === 1 ? l[j] <= g.lo : h[j] >= g.hi) { g.filled = j; break }
    out.push(g)
  }
  return out
}

/* ------------------------------------------------------------ technical rating */

export interface Rating { all: Arr; ma: Arr; osc: Arr }
export const ratingLabel = (x: number) => (Number.isNaN(x) ? 'n/a' : x > 0.5 ? 'Strong buy' : x > 0.1 ? 'Buy' : x >= -0.1 ? 'Neutral' : x >= -0.5 ? 'Sell' : 'Strong sell')

/** Average vote of 15 moving-average and 11 oscillator rules, each worth -1, 0 or +1. */
export function technicalRating(h: Arr, l: Arr, c: Arr, v: Arr): Rating {
  const n = c.length
  const maSet: Arr[] = []
  for (const len of [10, 20, 30, 50, 100, 200]) maSet.push(ta.sma(c, len), ta.ema(c, len))
  maSet.push(ta.hma(c, 9), ta.vwma(c, v, 20))
  const don = (len: number) => ta.zip(ta.highest(h, len), ta.lowest(l, len), (x, y) => (x + y) / 2)
  const tenkan = don(9), kijun = don(26), spanB = don(52)
  const rsi = ta.rsi(c, 14)
  const k = ta.sma(ta.stoch(c, h, l, 14), 3), d = ta.sma(k, 3)
  const tp = ta.map(c, (x, i) => (h[i] + l[i] + x) / 3)
  const cci = ta.cci(tp, 20)
  const { plus, minus, adx } = ta.dmi(h, l, c, 14)
  const hl2 = ta.zip(h, l, (x, y) => (x + y) / 2)
  const ao = ta.sub(ta.sma(hl2, 5), ta.sma(hl2, 34))
  const mom = ta.change(c, 10)
  const m = ta.macd(c)
  const srk = ta.sma(ta.stoch(rsi, rsi, rsi, 14), 3), srd = ta.sma(srk, 3)
  const wr = ta.map(ta.stoch(c, h, l, 14), x => x - 100)
  const e13 = ta.ema(c, 13)
  const bull = ta.sub(h, e13), bear = ta.sub(l, e13)
  const uo = ultimate(h, l, c, 7, 14, 28)
  const e50 = ta.ema(c, 50)
  const maR = ta.arr(n), oscR = ta.arr(n), all = ta.arr(n)
  for (let i = 1; i < n; i++) {
    let s = 0, cnt = 0
    for (const x of maSet) if (!Number.isNaN(x[i])) { s += Math.sign(c[i] - x[i]); cnt++ }
    if (i >= 77) {
      const sa = (tenkan[i - 25] + kijun[i - 25]) / 2, sb = spanB[i - 25]
      cnt++
      if (sa > sb && c[i] > sa && c[i] > kijun[i] && tenkan[i] > kijun[i]) s++
      else if (sa < sb && c[i] < sa && c[i] < kijun[i] && tenkan[i] < kijun[i]) s--
    }
    if (cnt) maR[i] = s / cnt
    let q = 0, qn = 0
    const vote = (ready: number, buy: boolean, sell: boolean) => { if (!Number.isNaN(ready)) { qn++; q += buy ? 1 : sell ? -1 : 0 } }
    const up = c[i] > e50[i]
    vote(rsi[i - 1], rsi[i] < 30 && rsi[i] > rsi[i - 1], rsi[i] > 70 && rsi[i] < rsi[i - 1])
    vote(d[i], k[i] < 20 && d[i] < 20 && k[i] > d[i], k[i] > 80 && d[i] > 80 && k[i] < d[i])
    vote(cci[i - 1], cci[i] < -100 && cci[i] > cci[i - 1], cci[i] > 100 && cci[i] < cci[i - 1])
    vote(adx[i], adx[i] > 20 && plus[i] > minus[i], adx[i] > 20 && plus[i] < minus[i])
    vote(ao[i - 1], ao[i] > 0 && ao[i] > ao[i - 1], ao[i] < 0 && ao[i] < ao[i - 1])
    vote(mom[i - 1], mom[i] > mom[i - 1], mom[i] < mom[i - 1])
    vote(m.signal[i], m.line[i] > m.signal[i], m.line[i] < m.signal[i])
    vote(srd[i], !up && srk[i] < 20 && srd[i] < 20 && srk[i] > srd[i], up && srk[i] > 80 && srd[i] > 80 && srk[i] < srd[i])
    vote(wr[i - 1], wr[i] < -80 && wr[i] > wr[i - 1], wr[i] > -20 && wr[i] < wr[i - 1])
    vote(e50[i], up && bear[i] < 0 && bear[i] > bear[i - 1], !up && bull[i] > 0 && bull[i] < bull[i - 1])
    vote(uo[i], uo[i] > 70, uo[i] < 30)
    if (qn) oscR[i] = q / qn
    if (cnt && qn) all[i] = (maR[i] + oscR[i]) / 2
  }
  return { all, ma: maR, osc: oscR }
}

export function ultimate(h: Arr, l: Arr, c: Arr, s: number, m: number, g: number): Arr {
  const bp = ta.map(c, (x, i) => (i ? x - Math.min(l[i], c[i - 1]) : NaN))
  const tr = ta.map(c, (_, i) => (i ? Math.max(h[i], c[i - 1]) - Math.min(l[i], c[i - 1]) : NaN))
  const avg = (len: number) => ta.ratio(ta.sum(bp, len), ta.sum(tr, len))
  const a = avg(s), b = avg(m), d = avg(g)
  return ta.map(a, (x, i) => (100 * (4 * x + 2 * b[i] + d[i])) / 7)
}

/* ------------------------------------------------------------ fib */

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

/** The most recent significant leg, from its origin to its extreme. */
export function dominantLeg(h: Arr, l: Arr, c: Arr, mult = 6): { a: Pivot; b: Pivot } | null {
  for (let m = mult; m >= 2; m -= 1) {
    const { pts, forming } = zigzag(h, l, c, m)
    const z = forming ? [...pts, forming] : pts
    if (z.length >= 2) return { a: z[z.length - 2], b: z[z.length - 1] }
  }
  return null
}

/* ------------------------------------------------------------ written summary */

export interface Analysis {
  price: number
  rating: number
  maRating: number
  oscRating: number
  ratingText: string
  trend: Dir
  trendStrength: number
  trendText: string
  volPctile: number
  squeeze: boolean
  support: Level | null
  resistance: Level | null
  levels: Level[]
  patterns: ChartPattern[]
  candles: CandleHit[]
  divs: Divergence[]
  structure: StructureBreak | null
  rsi: number
  atrPct: number
  notes: { text: string; bias: Dir }[]
}

export function analyze(bars: Bar[], fmt: (p: number) => string): Analysis | null {
  const n = bars.length
  if (n < 60) return null
  const h = ta.from(bars, b => b.h), l = ta.from(bars, b => b.l), c = ta.from(bars, b => b.c), v = ta.from(bars, b => b.v)
  const i = n - 1
  const price = c[i]
  const r = technicalRating(h, l, c, v)
  const { adx, plus, minus } = ta.dmi(h, l, c, 14)
  const e20 = ta.ema(c, 20), e50 = ta.ema(c, 50), e200 = ta.ema(c, 200)
  const rsi = ta.rsi(c, 14)
  const atr = ta.atr(h, l, c, 14)
  const lv = levels(h, l, c, v)
  const sup = lv.filter(x => x.p < price).sort((a, b) => b.p - a.p)[0] ?? null
  const res = lv.filter(x => x.p > price).sort((a, b) => a.p - b.p)[0] ?? null
  const pats = chartPatterns(h, l, c)
  const livePats = pats.filter(p => p.status === 'forming' || (p.breakAt !== null && i - p.breakAt <= 12))
  const cds = candlePatterns(bars, n - 4)
  const divs = [...divergences(h, l, rsi, 'RSI'), ...divergences(h, l, ta.macd(c).hist, 'MACD')].filter(d => i - d.conf <= 12)
  const ms = marketStructure(bars, 5)
  const lastBreak = ms.breaks[ms.breaks.length - 1] ?? null
  // Trend: average alignment, direction of the medium average, and structure
  let t = 0
  t += Math.sign(e20[i] - e50[i])
  t += Math.sign(e50[i] - e50[i - 5])
  if (!Number.isNaN(e200[i])) t += Math.sign(price - e200[i])
  t += ms.trend
  const trend: Dir = t >= 2 ? 1 : t <= -2 ? -1 : 0
  const bbw = ta.zip(ta.stdev(c, 20), ta.sma(c, 20), (s, m) => (4 * s) / m)
  const win = Array.from(bbw.slice(-200)).filter(x => !Number.isNaN(x))
  const volPctile = win.length ? (100 * win.filter(x => x <= bbw[i]).length) / win.length : 50
  const kc = ta.ema(ta.trueRange(h, l, c), 20)
  const squeeze = 2 * ta.last(ta.stdev(c, 20)) < 1.5 * kc[i]
  const strength = adx[i] || 0
  const notes: Analysis['notes'] = []
  const pct = (p: number) => `${(Math.abs(p / price - 1) * 100).toFixed(2)}%`
  const sw = strength > 40 ? 'very strong' : strength > 25 ? 'strong' : strength > 18 ? 'moderate' : 'weak'
  const trendText = trend === 0 ? 'No clear trend' : `${sw[0].toUpperCase() + sw.slice(1)} ${trend === 1 ? 'uptrend' : 'downtrend'}`
  notes.push({ bias: trend, text: `${trendText}. ADX ${strength.toFixed(0)}, ${plus[i] > minus[i] ? 'buyers' : 'sellers'} in control of directional movement.` })
  if (lastBreak && i - lastBreak.i <= 30) notes.push({ bias: lastBreak.dir, text: `${lastBreak.type === 'BOS' ? 'Break of structure' : 'Change of character'} ${lastBreak.dir === 1 ? 'up' : 'down'} through ${fmt(lastBreak.p)}, ${i === lastBreak.i ? 'this bar' : `${i - lastBreak.i} bar${i - lastBreak.i === 1 ? '' : 's'} ago`}.` })
  if (rsi[i] > 70) notes.push({ bias: -1, text: `RSI ${rsi[i].toFixed(0)} is overbought.` })
  else if (rsi[i] < 30) notes.push({ bias: 1, text: `RSI ${rsi[i].toFixed(0)} is oversold.` })
  for (const p of livePats.slice(-2)) {
    const tgt = p.target !== null ? `, measured target ${fmt(p.target)} (${pct(p.target)} away)` : ''
    notes.push({ bias: p.bias, text: `${p.name} ${p.status === 'forming' ? 'forming' : p.status === 'target' ? 'reached its target' : p.status === 'failed' ? 'failed after breaking out' : 'broke out'}${p.status === 'confirmed' || (p.status === 'forming' && p.target !== null) ? tgt : ''}.` })
  }
  for (const d of divs.slice(-2)) notes.push({ bias: d.bias, text: `${d.hidden ? 'Hidden' : 'Regular'} ${d.bias === 1 ? 'bullish' : 'bearish'} ${d.osc} divergence.` })
  for (const k of cds.slice(-2)) notes.push({ bias: k.bias, text: `${k.name} ${k.i === i ? 'on the current bar' : `${i - k.i} bar${i - k.i > 1 ? 's' : ''} ago`}.` })
  if (squeeze) notes.push({ bias: 0, text: 'Bollinger Bands are inside the Keltner Channel: volatility is compressed, and expansion often follows.' })
  else if (volPctile > 90) notes.push({ bias: 0, text: 'Volatility is in the top tenth of the last 200 bars.' })
  if (sup) notes.push({ bias: 0, text: `Nearest support ${fmt(sup.p)}, ${pct(sup.p)} below, touched ${sup.touches} times.` })
  if (res) notes.push({ bias: 0, text: `Nearest resistance ${fmt(res.p)}, ${pct(res.p)} above, touched ${res.touches} times.` })
  return {
    price, rating: r.all[i], maRating: r.ma[i], oscRating: r.osc[i], ratingText: ratingLabel(r.all[i]), trend, trendStrength: strength, trendText,
    volPctile, squeeze, support: sup, resistance: res, levels: lv, patterns: livePats, candles: cds, divs, structure: lastBreak,
    rsi: rsi[i], atrPct: (100 * atr[i]) / price, notes,
  }
}
