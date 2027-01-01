/** Watches alert conditions while the page is open, and checks what was missed after it was closed. */
import { fetchBars, finest, getSeries, isFormula, label, release, type Series } from '../data/feed'
import { CondEval, dated, describe, type Cond } from '../engine/conditions'
import { bucketEnd, iv, type Interval } from '../engine/intervals'
import { daysOf, type Days } from '../engine/since'
import type { Bar } from '../engine/types'
import { DEMO, leader, uid, useStore, type Alert } from './store'

/** A plain "price crosses a number" alert, which can be judged on every tick. */
export function levelOf(a: Pick<Alert, 'conds'>): { op: string; v: number } | null {
  const c = a.conds[0]
  return a.conds.length === 1 && c.k === 'cmp' && !((c.past ?? 0) > 1) && c.a.k === 'price' && c.a.f === 'close' && c.b.k === 'num' && ['xup', 'xdn', 'x'].includes(c.op) ? { op: c.op, v: c.b.v } : null
}
/** Did price pass the level somewhere between two observations? */
export function crossed(op: string, v: number, from: number, to: number): boolean {
  const up = from < v && to >= v, dn = from > v && to <= v
  return op === 'xup' ? up : op === 'xdn' ? dn : up || dn
}
const endOf = (bars: Bar[], k: number, i: Interval) => (k < bars.length - 1 ? Math.min(bucketEnd(bars[k].t, i), bars[k + 1].t) : bucketEnd(bars[k].t, i))
/** Is bar k finished? The newest one only when its time is over and nothing of it can still be on its way. */
export const ended = (bars: Bar[], k: number, i: Interval, now: number, known: (t: number) => boolean = () => true) => { const end = endOf(bars, k, i); return end <= now && (k < bars.length - 1 || known(end)) }
/** First finished bar after `since` on which the alert was true, for alerts missed while closed. Bars up to `done` have been reported. */
export function missed(a: Pick<Alert, 'conds' | 'interval'>, bars: Bar[], since: number, now: number, done = 0, known?: (t: number) => boolean, days?: Days): number | null {
  const i = iv(a.interval), hits = new CondEval(bars, i.ms, days).all(a.conds)
  for (let k = 1; k < bars.length; k++) if (hits[k] && bars[k].t > done && endOf(bars, k, i) > since && ended(bars, k, i, now, known)) return k
  return null
}
/**
 * First time after `since` that price passed a level, from fine bars. `seen` is the price at that moment. The bar that
 * was running then may have touched the level earlier, so only its close counts.
 */
export function missedLevel(op: string, v: number, bars: Bar[], ms: number, since: number, seen?: number, skip: (t: number) => boolean = () => false): { t: number; p: number } | null {
  let from = seen
  for (const b of bars) {
    if (b.t + ms <= since) { if (seen === undefined) from = b.c; continue }
    const hit = (x: number, y: number) => crossed(op, v, x, y)
    if (b.t < since ? from !== undefined && hit(from, b.c) : (from !== undefined && (hit(from, b.h) || hit(from, b.l))) || hit(b.h, b.c) || hit(b.l, b.c)) { if (!skip(b.t)) return { t: b.t + ms, p: b.c } }
    from = b.c
  }
  return null
}
/** What a level alert remembers of the newest bar: which one, how far it reached, and the last price. */
export interface Look { t: number; h: number; l: number; p: number }
/**
 * The newest bar on which price passed a level since the last look. Updates are seconds apart, or an hour, so the highs
 * and lows that appeared in between count too. Returns the new look.
 */
export function touched(op: string, v: number, bars: Bar[], was: Look, flat = false): { look: Look; k: number | null } {
  const hi = (b: Bar) => (flat ? Math.max(b.o, b.c) : b.h), lo = (b: Bar) => (flat ? Math.min(b.o, b.c) : b.l), hit = (x: number, y: number) => crossed(op, v, x, y)
  let i = bars.length - 1, from = was.p, k: number | null = null
  while (i > 0 && bars[i - 1].t >= was.t) i--
  for (; i < bars.length; i++) {
    const b = bars[i], old = b.t === was.t, h = !old || hi(b) > was.h ? hi(b) : NaN, l = !old || lo(b) < was.l ? lo(b) : NaN
    if (hit(from, b.c) || hit(from, h) || hit(from, l) || hit(h, b.c) || hit(l, b.c)) k = i
    from = b.c
  }
  const e = bars[bars.length - 1]
  return { look: { t: e.t, h: hi(e), l: lo(e), p: e.c }, k }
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

/** Phones show a notification only through a service worker, which the single-file demo does not have. */
export const canNotify = () => typeof Notification !== 'undefined' && (!/Android/i.test(navigator.userAgent) || (!DEMO && 'serviceWorker' in navigator))
async function notify(title: string, body: string, tag: string) {
  if (!canNotify() || Notification.permission !== 'granted') return
  try { const n = new Notification(title, { body, tag }); n.onclick = () => { window.focus(); n.close() }; return } catch { /* a phone */ }
  try { await navigator.serviceWorker.register('./sw.js'); await (await navigator.serviceWorker.ready).showNotification(title, { body, tag, icon: './icon-192.png' }) } catch { /* It is in the alert log and on the page anyway. */ }
}

/** `bar` is the bar it happened on, which is stored so that the same event is never reported twice. */
function fire(a: Alert, symbol: string, price: number, t: number, late: boolean, bar: number) {
  const s = useStore.getState()
  const off = a.freq === 'once' ? [...new Set([...(s.alerts.find(x => x.id === a.id)?.off ?? []), symbol])] : []
  const text = a.note.trim() || alertText(a.conds), msg = `${label(symbol)} ${price}: ${text}`
  useStore.setState({
    log: [{ id: uid(), t, name: a.name, symbol, text, missed: late }, ...s.log].slice(0, 300),
    alerts: s.alerts.map(x => (x.id === a.id ? { ...x, fired: x.fired + 1, lastFired: t, done: { ...x.done, [symbol]: Math.max(bar, x.done?.[symbol] ?? 0) }, off, active: a.freq === 'once' && x.symbols.every(y => off.includes(y)) ? false : x.active } : x)),
  })
  s.toast(late ? `Missed while closed: ${msg}` : msg, 'alert')
  if (late) return
  if (a.sound) beep()
  void notify(a.name || label(symbol), msg, a.id + symbol)
  if (a.webhook) void sendWebhook(a.webhook, msg).then(e => { if (e) useStore.getState().toast(e, 'error') })
}

interface Watch { s: Series; off: () => void; look: Look; /** newest bar that has fired */ fired: number; /** newest finished bar that has been judged */ judged: number; timer: ReturnType<typeof setTimeout> | null; ready: boolean; /** still looking at what happened while the page was closed */ behind: boolean; /** the daily bars, for a change since a day */ d?: Series; days?: Days; /** older ones are on their way */ far?: boolean; /** not judged while the daily bars are behind, and since when */ wait?: boolean; odd?: number }
const watches = new Map<string, Watch>()
/** Prices can be older than the clock, so an alert has been checked only up to the newest price. */
const upTo = (s: Series, now: number) => Math.min(now, s.asOf ?? now)
const mark = (id: string, sym: string, t: number, p: number) => useStore.setState(s => ({ alerts: s.alerts.map(a => (a.id === id ? { ...a, checked: { ...a.checked, [sym]: t }, seen: { ...a.seen, [sym]: p } } : a)) }))

/** What happened while the page was closed. */
async function catchUp(a: Alert, sym: string, w: Watch, now: number) {
  const since = a.checked[sym] ?? a.created, L = levelOf(a), i = iv(a.interval), bars = w.s.bars, p = bars[bars.length - 1].c, done = a.done?.[sym] ?? 0
  let hit: { t: number; p: number; bar: number } | null = null
  const barAt = (t: number) => { let k = bars.length - 1; while (k > 0 && bars[k].t > t) k--; return bars[k].t }
  // A few seconds are not worth a request: nothing was closed for longer than a reload takes.
  if (L && a.freq !== 'close' && now - since > 5000) {
    const k = finest(sym, ['1m', '5m', '15m', '1h', '1D'].filter(x => (now - since) / iv(x).ms <= 900)) ?? '1D', from = a.seen?.[sym], flat = (b: Bar[]) => (isFormula(sym) ? b.map(x => ({ ...x, h: Math.max(x.o, x.c), l: Math.min(x.o, x.c) })) : b), told = (t: number) => !!done && barAt(t) <= done
    let h: { t: number; p: number } | null
    try { h = missedLevel(L.op, L.v, flat(await fetchBars(sym, k, 1000)), iv(k).ms, since, from, told) } catch { h = missedLevel(L.op, L.v, flat(bars), i.ms, since, from, told) }
    if (h) hit = { ...h, bar: barAt(h.t - 1) }
  } else if (!L || a.freq === 'close') { const k = missed(a, bars, since, now, done, t => w.s.whole(t), w.days); if (k !== null) hit = { t: endOf(bars, k, i), p: bars[k].c, bar: bars[k].t } }
  w.behind = false
  const cur = useStore.getState().alerts.find(x => x.id === a.id)
  if (!cur?.active || !watches.has(keyOf(cur, sym))) return
  mark(a.id, sym, upTo(w.s, now), p)
  // The price may have passed the level again while the older bars were loading.
  if (hit && w.fired < hit.bar) { w.fired = hit.bar; fire(cur, sym, hit.p, Math.min(now, hit.t), true, hit.bar) }
}

/**
 * The daily closes that a change since a day is counted from. Null as long as they do not go back far enough, or are behind
 * the bars: older than them, or from before a share split that the bars already count.
 */
function closes(w: Watch, from: string[], again: () => void): Days | null {
  const s = w.d!, d = s.bars, z = d.at(-1), b = w.s.bars, e = b[b.length - 1], DAY = 864e5, day = (x: { t: number }) => Math.floor(x.t / DAY), t = w.s.newest ?? e.t
  if (s.status !== 'ready' || !z) return null
  const back = Math.min(...from.map(f => (f === 'year' ? Date.UTC(new Date(t).getUTCFullYear() - 1, 0, 1) : Date.parse(f.split('/')[0])) - 10 * DAY))
  if (d[0].t > back && !s.done && d.length < 20000) { if (!w.far) { w.far = true; void s.until(back, 20000).finally(() => { setTimeout(() => { w.far = false; again() }, s.bars[0]?.t < d[0].t || s.done ? 0 : 61000) }) } return null }
  // Both were written at the same moment, so they fit. If one of them stays behind for long, the prices have to tell.
  const k = w.s.known, l = s.known
  if (k !== undefined && l !== undefined) { if (k && l && k.w === l.w) { w.odd = undefined; return daysOf(d) } if (Date.now() - (w.odd ??= Date.now()) < 20 * 6e4) return null }
  if (day(z) < day({ t }) && t - z.t > DAY / 2) return null
  const apart = (x: Bar, y?: Bar) => !!y && Math.abs(x.c / y.c - 1) > 0.25, last = w.s.interval.ms <= DAY ? b.findLast(x => day(x) < day(e)) : undefined
  return apart(e, z) || (last && apart(last, d.findLast(x => day(x) === day(last)))) ? null : daysOf(d)
}
function check(id: string, sym: string, w: Watch) {
  const a = useStore.getState().alerts.find(x => x.id === id)
  const bars = w.s.bars, n = bars.length
  if (!a?.active || w.s.status !== 'ready' || n < 2) return
  const now = Date.now(), from = dated(a.conds)
  if (from.length) { const d = closes(w, from, () => { if (watches.get(keyOf(a, sym)) === w) check(id, sym, w) }); w.wait = !d; if (!d) return; w.days = d }
  const b = bars[n - 1], i = iv(a.interval), over = (k: number) => ended(bars, k, i, now, t => w.s.whole(t))
  if (a.expires && now > a.expires) { useStore.setState(s => ({ alerts: s.alerts.map(x => (x.id === id ? { ...x, active: false } : x)) })); return }
  if (!w.ready) { w.ready = true; w.look = { t: b.t, h: b.h, l: b.l, p: b.c }; w.judged = over(n - 1) ? b.t : bars[n - 2].t; w.fired = a.done?.[sym] ?? 0; void catchUp(a, sym, w, now) }
  // That may have been all it was waiting for.
  const cur = useStore.getState().alerts.find(x => x.id === id)
  if (!cur?.active || (cur.freq === 'once' && cur.off?.includes(sym))) return
  /** When a past bar was over, or now for the running one. */
  const at = (k: number) => Math.min(k < n - 1 || over(k) ? endOf(bars, k, i) : upTo(w.s, now), now)
  const hit = (k: number, t: number) => { w.fired = bars[k].t; fire(a, sym, bars[k].c, t, false, bars[k].t); mark(id, sym, upTo(w.s, now), b.c) }
  const L = levelOf(a)
  if (L && a.freq !== 'close') {
    const r = touched(L.op, L.v, bars, w.look, isFormula(sym))
    w.look = r.look
    if (r.k !== null && bars[r.k].t > w.fired) hit(r.k, at(r.k))
    return
  }
  // Several bars can be new at once, after a pause or when prices come once an hour. Each is judged, and the newest hit counts.
  const last = a.freq === 'close' && !over(n - 1) ? n - 2 : n - 1
  let first = last
  while (first > 0 && bars[first - 1].t > w.judged) first--
  if (a.freq === 'close' && bars[last].t <= w.judged) return
  const all = new CondEval(bars, i.ms, w.days).all(a.conds)
  for (let k = last; k >= first; k--) if (all[k] && bars[k].t > w.fired) { hit(k, at(k)); break }
  w.judged = over(last) ? bars[last].t : bars[last - 1].t
}

const keyOf = (a: Alert, sym: string) => `${a.id}|${sym}|${a.interval}|${JSON.stringify(a.conds)}|${a.freq}`
function sync(alerts: Alert[]) {
  const want = new Map<string, { a: Alert; sym: string }>()
  for (const a of alerts) if (a.active) for (const sym of a.symbols) if (a.freq !== 'once' || !a.off?.includes(sym)) want.set(keyOf(a, sym), { a, sym })
  for (const [k, w] of watches) if (!want.has(k)) { w.off(); if (w.timer) clearTimeout(w.timer); release(w.s); if (w.d) release(w.d); watches.delete(k) }
  for (const [k, { a, sym }] of want) {
    if (watches.has(k)) continue
    const s = getSeries(sym, a.interval), hold = s.hold(), w: Watch = { s, off: () => {}, look: { t: 0, h: NaN, l: NaN, p: NaN }, fired: 0, judged: 0, timer: null, ready: false, behind: true }
    watches.set(k, w)
    const quick = !!levelOf(a) && a.freq !== 'close'
    const run = () => check(a.id, sym, w)
    const soon = (q: string) => { if (q === 'status') return; if (quick) run(); else w.timer ??= setTimeout(() => { w.timer = null; run() }, 1000) }, off = [s.on(soon), hold]
    if (dated(a.conds).length) { w.d = getSeries(sym, '1D'); off.push(w.d.on(soon), w.d.hold()) }
    w.off = () => off.forEach(f => f())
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
  setInterval(() => {
    const t = Date.now(), now = new Map<string, [number, number]>()
    for (const [k, w] of watches) {
      const [id, sym] = k.split('|')
      // The last bar of a day is over when its time is, although no new price arrives to say so.
      if (w.ready && !w.behind && w.s.live && !w.timer) check(id, sym, w)
      if (w.ready && !w.behind && !w.wait && w.s.live && w.s.bars.length) now.set(`${id}|${sym}`, [upTo(w.s, t), w.s.bars[w.s.bars.length - 1].c])
    }
    // Remember how far each alert has been checked, so that reopening the page can look back.
    const old = (a: Alert) => (a.active ? a.symbols.filter(y => { const q = now.get(`${a.id}|${y}`); return q && (a.checked[y] !== q[0] || a.seen?.[y] !== q[1]) }) : [])
    if (useStore.getState().alerts.some(a => old(a).length)) useStore.setState(s => ({ alerts: (seen = s.alerts.map(a => { const ys = old(a); return ys.length ? { ...a, checked: { ...a.checked, ...Object.fromEntries(ys.map(y => [y, now.get(`${a.id}|${y}`)![0]])) }, seen: { ...a.seen, ...Object.fromEntries(ys.map(y => [y, now.get(`${a.id}|${y}`)![1]])) } } : a })) }))
  }, 30000)
}
export const alertState = (a: Alert): 'live' | 'waiting' | 'error' | 'other' | 'paused' => {
  const S = useStore.getState()
  if (S.guest) return S.popped ? 'other' : 'paused'
  for (const [k, w] of watches) if (k.startsWith(`${a.id}|`)) return w.s.status === 'error' || w.d?.status === 'error' ? 'error' : w.s.live ? 'live' : 'waiting'
  return leader.on ? 'waiting' : 'other'
}
