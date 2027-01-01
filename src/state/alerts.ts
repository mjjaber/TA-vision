/** Watches alert conditions while the page is open, and checks what was missed after it was closed. */
import { fetchBars, getSeries, label, release, type Series } from '../data/feed'
import { CondEval, describe, type Cond } from '../engine/conditions'
import { bucketEnd, iv } from '../engine/intervals'
import type { Bar } from '../engine/types'
import { leader, uid, useStore, type Alert } from './store'

/** A plain "price crosses a number" alert, which can be judged on every tick. */
export function levelOf(a: Pick<Alert, 'conds'>): { op: string; v: number } | null {
  const c = a.conds[0]
  return a.conds.length === 1 && c.k === 'cmp' && c.a.k === 'price' && c.a.f === 'close' && c.b.k === 'num' && ['xup', 'xdn', 'x'].includes(c.op) ? { op: c.op, v: c.b.v } : null
}
/** Did price pass the level somewhere between two observations? */
export function crossed(op: string, v: number, from: number, to: number): boolean {
  const up = from < v && to >= v, dn = from > v && to <= v
  return op === 'xup' ? up : op === 'xdn' ? dn : up || dn
}
/** First finished bar after `since` on which the alert was true, for alerts missed while closed. */
export function missed(a: Pick<Alert, 'conds' | 'interval'>, bars: Bar[], since: number, now: number): number | null {
  const i = iv(a.interval), hits = new CondEval(bars, i.ms).all(a.conds)
  for (let k = 1; k < bars.length; k++) { const end = bucketEnd(bars[k].t, i); if (end > since && end <= now && hits[k]) return k }
  return null
}
/**
 * First time after `since` that price passed a level, from fine bars. `seen` is the price at that moment. The bar that
 * was running then may have touched the level earlier, so only its close counts.
 */
export function missedLevel(op: string, v: number, bars: Bar[], ms: number, since: number, seen?: number): { t: number; p: number } | null {
  let from = seen
  for (const b of bars) {
    if (b.t + ms <= since) { if (seen === undefined) from = b.c; continue }
    const hit = (x: number, y: number) => crossed(op, v, x, y)
    if (b.t < since ? from !== undefined && hit(from, b.c) : (from !== undefined && (hit(from, b.h) || hit(from, b.l))) || hit(b.h, b.c) || hit(b.l, b.c)) return { t: b.t + ms, p: b.c }
    from = b.c
  }
  return null
}
export const alertText = (conds: Cond[]) => conds.map(describe).join(', and ')

let audio: AudioContext | null = null
export function beep() {
  try {
    audio ??= new AudioContext()
    void audio.resume()
    for (const [k, f] of [660, 880].entries()) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + k * 0.16
      o.frequency.value = f; o.type = 'sine'
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3)
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.32)
    }
  } catch { /* No audio device. */ }
}

/** Discord and Slack expect their own field names; everything else gets readable text. */
export function webhookBody(url: string, msg: string): { body: string; headers: Record<string, string> } {
  if (/discord(app)?\.com\/api\/webhooks/.test(url)) return { body: JSON.stringify({ content: msg }), headers: { 'content-type': 'application/json' } }
  // Slack and ntfy accept a "simple" request, which avoids a cross-origin check they would fail.
  if (/hooks\.slack\.com/.test(url)) return { body: JSON.stringify({ text: msg }), headers: {} }
  return { body: msg, headers: {} }
}
export async function sendWebhook(url: string, msg: string): Promise<string | null> {
  try { const r = await fetch(url, { method: 'POST', ...webhookBody(url, msg) }); return r.ok ? null : `The webhook answered with an error (${r.status}).` } catch { return 'The webhook could not be reached. It may not accept requests from a browser.' }
}

/** Android browsers have the notification setting, but only let installed apps use it. */
export const canNotify = () => typeof Notification !== 'undefined' && !/Android/i.test(navigator.userAgent)

function fire(a: Alert, symbol: string, price: number, t: number, late: boolean) {
  const s = useStore.getState()
  const text = a.note.trim() || alertText(a.conds), msg = `${label(symbol)} ${price}: ${text}`
  useStore.setState({
    log: [{ id: uid(), t, name: a.name, symbol, text, missed: late }, ...s.log].slice(0, 300),
    alerts: s.alerts.map(x => (x.id === a.id ? { ...x, fired: x.fired + 1, lastFired: t, active: a.freq === 'once' ? false : x.active } : x)),
  })
  s.toast(late ? `Missed while closed: ${msg}` : msg, 'alert')
  if (late) return
  if (a.sound) beep()
  try { if (canNotify() && Notification.permission === 'granted') new Notification(a.name || label(symbol), { body: msg, tag: a.id + symbol }) } catch { /* Some browsers only allow this from a service worker. */ }
  if (a.webhook) void sendWebhook(a.webhook, msg).then(e => { if (e) useStore.getState().toast(e, 'error') })
}

interface Watch { s: Series; off: () => void; prev: number; firedBar: number; last: number; timer: ReturnType<typeof setTimeout> | null; ready: boolean; /** still looking at what happened while the page was closed */ behind: boolean }
const watches = new Map<string, Watch>()
const mark = (id: string, sym: string, t: number, p: number) => useStore.setState(s => ({ alerts: s.alerts.map(a => (a.id === id ? { ...a, checked: { ...a.checked, [sym]: t }, seen: { ...a.seen, [sym]: p } } : a)) }))

/** What happened while the page was closed. */
async function catchUp(a: Alert, sym: string, w: Watch, now: number) {
  const since = a.checked[sym] ?? a.created, L = levelOf(a), i = iv(a.interval), bars = w.s.bars, p = bars[bars.length - 1].c
  let hit: { t: number; p: number } | null = null
  // A minute is not worth a request: nothing was closed for longer than a reload takes.
  if (L && a.freq !== 'close' && now - since > 5000) {
    const k = ['1m', '5m', '15m', '1h', '1D'].find(x => (now - since) / iv(x).ms <= 900) ?? '1D', from = a.seen?.[sym]
    try { hit = missedLevel(L.op, L.v, await fetchBars(sym, k, 1000), iv(k).ms, since, from) } catch { hit = missedLevel(L.op, L.v, bars, i.ms, since, from) }
  } else if (!L || a.freq === 'close') { const k = missed(a, bars, since, now); if (k !== null) hit = { t: bucketEnd(bars[k].t, i), p: bars[k].c } }
  w.behind = false
  const cur = useStore.getState().alerts.find(x => x.id === a.id)
  if (!cur?.active || !watches.has(keyOf(cur, sym))) return
  mark(a.id, sym, now, p)
  if (hit) fire(cur, sym, hit.p, Math.min(now, hit.t), true)
}

function check(id: string, sym: string, w: Watch) {
  const a = useStore.getState().alerts.find(x => x.id === id)
  const bars = w.s.bars, n = bars.length
  if (!a?.active || w.s.status !== 'ready' || n < 2) return
  const now = Date.now(), b = bars[n - 1], i = iv(a.interval)
  if (a.expires && now > a.expires) { useStore.setState(s => ({ alerts: s.alerts.map(x => (x.id === id ? { ...x, active: false } : x)) })); return }
  if (!w.ready) { w.ready = true; w.prev = b.c; w.last = b.t; void catchUp(a, sym, w, now) }
  const L = levelOf(a)
  if (L && a.freq !== 'close') {
    const hit = crossed(L.op, L.v, w.prev, b.c)
    w.prev = b.c
    if (hit && w.firedBar !== b.t) { w.firedBar = b.t; fire(a, sym, b.c, now, false) }
    return
  }
  w.prev = b.c
  const ev = new CondEval(bars, i.ms), all = ev.all(a.conds)
  if (a.freq === 'close') {
    if (b.t > w.last) { if (all[n - 2] && w.firedBar !== bars[n - 2].t) { w.firedBar = bars[n - 2].t; fire(a, sym, bars[n - 2].c, now, false) } w.last = b.t }
  } else if (all[n - 1] && w.firedBar !== b.t) { w.firedBar = b.t; fire(a, sym, b.c, now, false) }
}

const keyOf = (a: Alert, sym: string) => `${a.id}|${sym}|${a.interval}|${JSON.stringify(a.conds)}|${a.freq}`
function sync(alerts: Alert[]) {
  const want = new Map<string, { a: Alert; sym: string }>()
  for (const a of alerts) if (a.active) for (const sym of a.symbols) want.set(keyOf(a, sym), { a, sym })
  for (const [k, w] of watches) if (!want.has(k)) { w.off(); if (w.timer) clearTimeout(w.timer); release(w.s); watches.delete(k) }
  for (const [k, { a, sym }] of want) {
    if (watches.has(k)) continue
    const s = getSeries(sym, a.interval), hold = s.hold(), w: Watch = { s, off: () => {}, prev: NaN, firedBar: 0, last: 0, timer: null, ready: false, behind: true }
    watches.set(k, w)
    const quick = !!levelOf(a) && a.freq !== 'close'
    const run = () => check(a.id, sym, w)
    const off = s.on(q => { if (q === 'status') return; if (quick) run(); else w.timer ??= setTimeout(() => { w.timer = null; run() }, 1000) })
    w.off = () => { off(); hold() }
    if (s.status === 'ready') setTimeout(run)
  }
}

/** Only one tab watches, so that an alert never fires twice. Another takes over when it closes. */
export function startAlerts() {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks) { begin(); return }
  locks.request('ta-vision-alerts', () => { begin(); return new Promise<void>(() => {}) }).catch(() => { if (!leader.on) begin() })
}
function begin() {
  leader.on = true
  let seen: Alert[] | null = null
  const go = (alerts: Alert[]) => { if (alerts === seen) return; seen = alerts; sync(alerts) }
  go(useStore.getState().alerts)
  useStore.subscribe(s => { if (!s.guest) go(s.alerts) })
  // Remember how far each alert has been checked, so that reopening the page can look back.
  setInterval(() => {
    const t = Date.now(), now = new Map<string, number>()
    for (const [k, w] of watches) if (w.ready && !w.behind && w.s.live && w.s.bars.length) { const [id, sym] = k.split('|'); now.set(`${id}|${sym}`, w.s.bars[w.s.bars.length - 1].c) }
    if (now.size) useStore.setState(s => ({ alerts: (seen = s.alerts.map(a => { const ys = a.active ? a.symbols.filter(y => now.has(`${a.id}|${y}`)) : []; return ys.length ? { ...a, checked: { ...a.checked, ...Object.fromEntries(ys.map(y => [y, t])) }, seen: { ...a.seen, ...Object.fromEntries(ys.map(y => [y, now.get(`${a.id}|${y}`)!])) } } : a })) }))
  }, 30000)
}
export const alertState = (a: Alert): 'live' | 'waiting' | 'error' | 'other' | 'paused' => {
  const S = useStore.getState()
  if (S.guest) return S.popped ? 'other' : 'paused'
  for (const [k, w] of watches) if (k.startsWith(`${a.id}|`)) return w.s.status === 'error' ? 'error' : w.s.live ? 'live' : 'waiting'
  return leader.on ? 'waiting' : 'other'
}
