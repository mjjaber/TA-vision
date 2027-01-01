/** Background work that is not tied to one component: paper orders, replay clock and window linking. */
import { lastQuote, watchQuotes, type Quote } from '../data/feed'
import { bucketEnd } from '../engine/intervals'
import { onPrice } from './paper'
import { runtimes } from './runtime'
import { registerScripts } from './scripts'
import { startAlerts } from './alerts'
import { activeCell, useStore } from './store'

/** Latest price: an open chart is fresher than a polled quote. */
export function priceOf(symbol: string): number | undefined {
  for (const r of runtimes.values()) if (r.cell.symbol === symbol && r.series?.status === 'ready') return r.series.bars.at(-1)?.c
  return lastQuote(symbol)?.price
}

function paper() {
  let key = '', stop = () => {}
  const on = (q: Quote) => {
    const s = useStore.getState(), a = onPrice(s.account, q.symbol, q.price, Date.now())
    if (a !== s.account) { const f = a.fills[0]; useStore.setState({ account: a }); s.toast(`Paper ${f.why.toLowerCase()} filled: ${f.side === 1 ? 'bought' : 'sold'} ${+f.qty.toPrecision(6)} at ${f.price}`) }
  }
  const sync = () => {
    const a = useStore.getState().account
    const syms = [...new Set([...a.orders.map(o => o.symbol), ...a.positions.map(p => p.symbol)])].sort(), k = syms.join()
    if (k === key) return
    key = k
    stop()
    stop = watchQuotes(syms, on, true)
  }
  sync()
  useStore.subscribe((s, p) => { if (s.account !== p.account && !s.guest) sync() })
}

/* ------------------------------------------------------------ replay */

export function startReplay(t: number) {
  const s = useStore.getState(), r = runtimes.get(activeCell(s).id)
  if (!r?.series) return
  useStore.setState({ replay: { ...s.replay, on: true, picking: false, now: bucketEnd(t, r.iv), playing: false, trades: [], pos: 0, avg: 0, pnl: 0 } })
}
export function stepReplay(n = 1): boolean {
  const s = useStore.getState(), r = runtimes.get(activeCell(s).id)
  const b = r?.series?.bars
  if (!r || !b?.length || !s.replay.on) return false
  const k = r.raw.length - 1 + n
  if (k < 20) return false
  if (k >= b.length || bucketEnd(b[k].t, r.iv) > Date.now()) { useStore.setState({ replay: { ...s.replay, playing: false } }); s.toast('Replay has reached the latest finished bar.'); return false }
  useStore.setState({ replay: { ...s.replay, now: bucketEnd(b[k].t, r.iv) } })
  return true
}
export function stopReplay() { const s = useStore.getState(); useStore.setState({ replay: { ...s.replay, on: false, picking: false, playing: false } }) }
/** Trade during replay at the last visible close. side 0 closes the position. */
export function replayTrade(side: 1 | -1 | 0, qty = 1) {
  const s = useStore.getState(), r = runtimes.get(activeCell(s).id), b = r?.raw.at(-1)
  if (!b) return
  const rp = s.replay, q = side === 0 ? -rp.pos : side * qty
  if (!q) return
  const now = rp.pos + q, closing = rp.pos && Math.sign(q) !== Math.sign(rp.pos) ? Math.min(Math.abs(q), Math.abs(rp.pos)) : 0
  const pnl = rp.pnl + closing * Math.sign(rp.pos) * (b.c - rp.avg)
  const avg = !now ? 0 : !rp.pos || Math.sign(now) !== Math.sign(rp.pos) ? b.c : Math.sign(q) === Math.sign(rp.pos) ? (rp.avg * Math.abs(rp.pos) + b.c * Math.abs(q)) / Math.abs(now) : rp.avg
  useStore.setState({ replay: { ...rp, pos: now, avg, pnl, trades: [...rp.trades, { dir: q > 0 ? 1 : -1, p: b.c, t: b.t }] } })
}
function clock() {
  let t: ReturnType<typeof setInterval> | null = null, speed = 0
  useStore.subscribe(s => {
    const want = s.replay.on && s.replay.playing ? s.replay.speed : 0
    if (want === speed) return
    speed = want
    if (t) clearInterval(t)
    t = want ? setInterval(() => stepReplay(1), 1000 / want) : null
  })
}

/* ------------------------------------------------------------ linked windows */

let chan: BroadcastChannel | null = null
let quiet = false
/** Popped-out windows follow the main one and the other way round. A page opened from someone's link stays apart. */
function link() {
  const { guest, popped } = useStore.getState()
  if (guest && !popped) return
  try { chan = new BroadcastChannel('ta-vision') } catch { return }
  chan.onmessage = e => {
    const m = e.data, S = useStore.getState()
    if (m?.k === 'symbol' && typeof m.v === 'string' && m.popped === !S.popped) { quiet = true; if (activeCell(S).symbol !== m.v) S.setSymbol(m.v); quiet = false }
  }
  useStore.subscribe((s, p) => { if (!quiet && s.recent !== p.recent) chan?.postMessage({ k: 'symbol', v: s.recent[0], popped: s.popped }) })
}

let begun = false
/** `scripts` is false after a start that never finished, in case one of them was the reason. */
export function startEngine(scripts = true) {
  if (begun) return
  begun = true
  if (scripts) registerScripts(useStore.getState().scripts)
  useStore.subscribe((s, p) => { if (s.scripts !== p.scripts) { registerScripts(s.scripts); runtimes.forEach(r => { if (r.cell.inds.some(i => i.id.startsWith('script:'))) r.compute(true) }) } })
  clock()
  // Orders, alerts and the link between windows belong to the person's own page, not to a layout that is only being looked at.
  const own = () => { paper(); startAlerts() }
  link()
  if (!useStore.getState().guest) own()
  else { const off = useStore.subscribe(s => { if (!s.guest) { off(); if (!chan) link(); own() } }) }
}
