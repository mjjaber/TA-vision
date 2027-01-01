/** Price-based chart constructions. Input bars are time bars; output bars carry the time at which each brick completed. */
import * as ta from './ta'
import type { Bar } from './types'
import { niceStep } from './profile'

export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = []
  let po = NaN, pc = NaN
  for (const b of bars) {
    const c = (b.o + b.h + b.l + b.c) / 4
    const o = Number.isNaN(po) ? (b.o + b.c) / 2 : (po + pc) / 2
    out.push({ t: b.t, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), v: b.v, b: b.b })
    po = o; pc = c
  }
  return out
}

/** Default brick: the 14-bar ATR, rounded so that levels land on readable prices. */
export function autoBox(bars: Bar[], mult = 1): number {
  const a = ta.atr(ta.from(bars, b => b.h), ta.from(bars, b => b.l), ta.from(bars, b => b.c), Math.min(14, Math.max(1, bars.length - 1)))
  const valid = Array.from(a).filter(x => x > 0).sort((x, y) => x - y)
  return niceStep((valid[Math.floor(valid.length / 2)] || (bars.at(-1)?.c ?? 1) * 0.005) * mult)
}

export function renko(bars: Bar[], box: number): Bar[] {
  const out: Bar[] = []
  if (!bars.length || !(box > 0)) return out
  let base = Math.round(bars[0].c / box) * box
  let dir = 0, vol = 0, buy = 0, hasBuy = false
  let hi = bars[0].h, lo = bars[0].l
  const emit = (t: number, o: number, c: number, wick: number) => {
    out.push({ t, o, c, h: Math.max(o, c, c < o ? wick : -Infinity), l: Math.min(o, c, c > o ? wick : Infinity), v: vol, b: hasBuy ? buy : undefined })
    vol = 0; buy = 0
  }
  for (const b of bars) {
    vol += b.v
    if (b.b !== undefined) { buy += b.b; hasBuy = true }
    hi = Math.max(hi, b.h); lo = Math.min(lo, b.l)
    for (;;) {
      // `base` is the close of the last brick; reversing takes two boxes.
      const upAt = dir === -1 ? base + 2 * box : base + box
      const dnAt = dir === 1 ? base - 2 * box : base - box
      const eps = box * 1e-9
      if (b.c >= upAt - eps) { emit(b.t, upAt - box, upAt, lo); base = upAt; dir = 1; lo = upAt; hi = upAt }
      else if (b.c <= dnAt + eps) { emit(b.t, dnAt + box, dnAt, hi); base = dnAt; dir = -1; hi = dnAt; lo = dnAt }
      else break
    }
  }
  return out
}

/** Bars that each span exactly `range`, built from closes. */
export function rangeBars(bars: Bar[], range: number): Bar[] {
  const out: Bar[] = []
  if (!bars.length || !(range > 0)) return out
  let cur: Bar = { ...bars[0], h: bars[0].o, l: bars[0].o, c: bars[0].o, v: 0, b: undefined }
  for (const b of bars) {
    // Walk the likely path inside the bar: toward the nearer extreme first.
    const path = b.c >= b.o ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c]
    path.forEach((p, k) => {
      if (k === 0) { cur.v += b.v; if (b.b !== undefined) cur.b = (cur.b ?? 0) + b.b }
      for (;;) {
        if (p > cur.l + range * (1 + 1e-9)) {
          const c = cur.l + range
          out.push({ ...cur, h: c, c })
          cur = { t: b.t, o: c, h: c, l: c, c, v: 0 }
        } else if (p < cur.h - range * (1 + 1e-9)) {
          const c = cur.h - range
          out.push({ ...cur, l: c, c })
          cur = { t: b.t, o: c, h: c, l: c, c, v: 0 }
        } else break
      }
      cur.h = Math.max(cur.h, p); cur.l = Math.min(cur.l, p); cur.c = p
    })
  }
  out.push(cur)
  return out
}

export function lineBreak(bars: Bar[], lines = 3): Bar[] {
  const out: Bar[] = []
  let vol = 0
  for (const b of bars) {
    vol += b.v
    if (!out.length) { out.push({ t: b.t, o: b.o, c: b.c, h: Math.max(b.o, b.c), l: Math.min(b.o, b.c), v: vol }); vol = 0; continue }
    const last = out[out.length - 1]
    const ref = out.slice(-lines)
    const hi = Math.max(...ref.map(x => x.h)), lo = Math.min(...ref.map(x => x.l))
    const up = last.c >= last.o
    let o: number
    if (up ? b.c > last.h : b.c > hi) o = up ? last.c : last.o
    else if (up ? b.c < lo : b.c < last.l) o = up ? last.o : last.c
    else continue
    out.push({ t: b.t, o, c: b.c, h: Math.max(o, b.c), l: Math.min(o, b.c), v: vol })
    vol = 0
  }
  return out
}

/** Each output bar is one vertical Kagi line: o → c. */
export function kagi(bars: Bar[], reversal: number): Bar[] {
  const out: Bar[] = []
  if (!bars.length) return out
  let cur: Bar = { t: bars[0].t, o: bars[0].c, h: bars[0].c, l: bars[0].c, c: bars[0].c, v: 0 }
  let dir = 0
  for (const b of bars) {
    cur.v += b.v
    if (dir === 0) {
      if (Math.abs(b.c - cur.o) >= reversal) { dir = Math.sign(b.c - cur.o); cur.c = b.c }
    } else if (dir * (b.c - cur.c) > 0) cur.c = b.c
    else if (dir * (cur.c - b.c) >= reversal) {
      cur.h = Math.max(cur.o, cur.c); cur.l = Math.min(cur.o, cur.c)
      out.push(cur)
      cur = { t: b.t, o: cur.c, h: 0, l: 0, c: b.c, v: 0 }
      dir = -dir
    }
  }
  cur.h = Math.max(cur.o, cur.c); cur.l = Math.min(cur.o, cur.c)
  out.push(cur)
  return out
}

/** Point and figure: one output bar per column. o<c is a column of X, o>c a column of O. */
export function pointFigure(bars: Bar[], box: number, reversal = 3): Bar[] {
  const out: Bar[] = []
  if (!bars.length || !(box > 0)) return out
  const fl = (x: number) => Math.floor(x / box + 1e-9) * box
  const ce = (x: number) => Math.ceil(x / box - 1e-9) * box
  let dir = 0
  let top = fl(bars[0].c), bot = top, t = bars[0].t, vol = 0
  const close = () => { if (top > bot) out.push({ t, o: dir === 1 ? bot : top, c: dir === 1 ? top : bot, h: top, l: bot, v: vol }); vol = 0 }
  for (const b of bars) {
    vol += b.v
    if (dir >= 0 && fl(b.h) > top) { top = fl(b.h); if (!dir) dir = 1; continue }
    if (dir <= 0 && ce(b.l) < bot) { bot = ce(b.l); if (!dir) dir = -1; continue }
    if (dir === 1 && ce(b.l) <= top - reversal * box) { close(); dir = -1; top -= box; bot = ce(b.l); t = b.t }
    else if (dir === -1 && fl(b.h) >= bot + reversal * box) { close(); dir = 1; bot += box; top = fl(b.h); t = b.t }
  }
  close()
  return out
}
