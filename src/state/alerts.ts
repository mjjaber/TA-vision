/** Watches alert conditions while the page is open, and checks what was missed after it was closed. */
import { getSeries, label, release, type Series } from '../data/feed'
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
  const i = iv(a.interval), L = levelOf(a)
  const hits = L ? null : new CondEval(bars, i.ms).all(a.conds)
  for (let k = 1; k < bars.length; k++) {
    const end = bucketEnd(bars[k].t, i)
    if (end <= since || end > now) continue
    // A level can be reached inside the bar, so the whole range counts.
    if (L ? crossed(L.op, L.v, bars[k - 1].c, bars[k].h) || crossed(L.op, L.v, bars[k - 1].c, bars[k].l) : hits![k]) return k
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
  try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(a.name || label(symbol), { body: msg, tag: a.id + symbol }) } catch { /* Some browsers only allow this from a service worker. */ }
  if (a.webhook) void sendWebhook(a.webhook, msg).then(e => { if (e) useStore.getState().toast(e, 'error') })
}

interface Watch { s: Series; off: () => void; prev: number; firedBar: number; last: number; timer: ReturnType<typeof setTimeout> | null; ready: boolean }
const watches = new Map<string, Watch>()
const mark = (id: string, sym: string, t: number) => useStore.setState(s => ({ alerts: s.alerts.map(a => (a.id === id ? { ...a, checked: { ...a.checked, [sym]: t } } : a)) }))

function check(id: string, sym: string, w: Watch) {
  const a = useStore.getState().alerts.find(x => x.id === id)
  const bars = w.s.bars, n = bars.length
  if (!a?.active || w.s.status !== 'ready' || n < 2) return
  const now = Date.now(), b = bars[n - 1], i = iv(a.interval)
  if (a.expires && now > a.expires) { useStore.setState(s => ({ alerts: s.alerts.map(x => (x.id === id ? { ...x, active: false } : x)) })); return }
  if (!w.ready) {
    w.ready = true
    w.prev = b.c
    const since = a.checked[sym] ?? a.created, k = missed(a, bars, since, now)
    w.last = b.t
    mark(id, sym, now)
    if (k !== null) { fire(a, sym, bars[k].c, bucketEnd(bars[k].t, i), true); if (a.freq === 'once') return }
  }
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

function sync(alerts: Alert[]) {
  const want = new Map<string, { a: Alert; sym: string }>()
  for (const a of alerts) if (a.active) for (const sym of a.symbols) want.set(`${a.id}|${sym}|${a.interval}|${JSON.stringify(a.conds)}|${a.freq}`, { a, sym })
  for (const [k, w] of watches) if (!want.has(k)) { w.off(); if (w.timer) clearTimeout(w.timer); release(w.s); watches.delete(k) }
  for (const [k, { a, sym }] of want) {
    if (watches.has(k)) continue
    const s = getSeries(sym, a.interval), w: Watch = { s, off: () => {}, prev: NaN, firedBar: 0, last: 0, timer: null, ready: false }
    watches.set(k, w)
    const quick = !!levelOf(a) && a.freq !== 'close'
    const run = () => check(a.id, sym, w)
    w.off = s.on(q => { if (q === 'status') return; if (quick) run(); else w.timer ??= setTimeout(() => { w.timer = null; run() }, 1000) })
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
    const t = Date.now(), live = new Set<string>()
    for (const [k, w] of watches) if (w.ready && w.s.live) { const [id, sym] = k.split('|'); live.add(`${id}|${sym}`) }
    if (live.size) useStore.setState(s => ({ alerts: (seen = s.alerts.map(a => (a.active && a.symbols.some(y => live.has(`${a.id}|${y}`)) ? { ...a, checked: { ...a.checked, ...Object.fromEntries(a.symbols.filter(y => live.has(`${a.id}|${y}`)).map(y => [y, t])) } } : a))) }))
  }, 30000)
}
export const alertState = (a: Alert) => { for (const [k, w] of watches) if (k.startsWith(`${a.id}|`)) return w.s.status === 'error' ? 'error' : w.s.live ? 'live' : 'waiting'; return leader.on ? 'waiting' : 'other' }
