import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { allDays, eventsOf, FeedError, isFormula, label, providerOf } from '../data/feed'
import { idOf } from '../data/market'
import { even, growth, lately, payer, share, parted, splitWords } from '../engine/dividends'
import * as R from '../engine/report'
import { range, ruleById, usual } from '../engine/study'
import * as ta from '../engine/ta'
import type { Arr, Bar, Events } from '../engine/types'
import { stopReplay } from '../state/engine'
import { activeCell, DEMO, useStore } from '../state/store'
import { wanted } from './ChartCell'
import { useAge, useName } from './hooks'
import { Icon } from './icons'
import { big, cx, Empty, pct, Seg, tone } from './kit'
import { near, openSignal, since, Strength, useStudy, verdict } from './Market'

/* ------------------------------------------------------------ data */

interface Side { bars: Bar[]; ev: Events; /** with dividends */ v: Arr; /** very large payouts, which the older prices no longer contain */ big: [number, number, number][] }
interface Data { me: Side; market: Side | null; /** dividends could be looked up */ known: boolean; /** returns are without dividends on both sides: an index counts none, or they could not be loaded */ plain?: 'index' | 'lost' }
/** What a stock is measured against: the fund that holds the 500 largest US companies, because its dividends are known too. */
const YARD: Record<string, { id: string; name: string }> = { STOCK: { id: 'STOCK:SPY', name: 'S&P 500 fund' }, TD: { id: 'TD:SPY', name: 'S&P 500 fund' }, SIM: { id: 'SIM:ORBIT', name: 'Orbit Composite' } }
export const yard = (s: string) => YARD[s.split(':')[0]]

function useReport(symbol: string) {
  const [st, set] = useState<{ s: string; d: Data | null; err: FeedError | null }>({ s: '', d: null, err: null }), [n, again] = useState(0)
  useEffect(() => {
    let off = false
    const none: Events = { div: [], split: [] }
    let soon: ReturnType<typeof setTimeout> | undefined
    const side = async (s: string): Promise<[Side, boolean]> => { let ok = true; const [bars, ev] = await Promise.all([allDays(s), eventsOf(s).catch(() => { ok = false; return none })]), e = even(bars, ev.div); return [{ bars: e.bars, ev, v: growth(e.bars, e.div), big: e.big }, ok] }
    const bare = (x: Side): Side => ({ ...x, v: ta.from(x.bars, b => b.c) })
    const go = async () => {
      if (isFormula(symbol)) { set({ s: symbol, d: null, err: new FeedError('A report is about one stock, and this chart shows a formula.', 'setup') }); return }
      try {
        const y = yard(symbol), [[me, ok], other] = await Promise.all([side(symbol), y && y.id !== symbol ? side(y.id).catch(() => null) : null])
        if (off) return
        if (me.bars.length < 30) throw new FeedError(`There are only ${me.bars.length} daily prices of ${label(symbol)}, too few for a report.`, 'symbol')
        // Either both with dividends or both without them. Anything else is no comparison.
        const plain = symbol.includes(':^') ? 'index' : !ok || (other && !other[1]) ? 'lost' : undefined
        set({ s: symbol, d: { me: plain ? bare(me) : me, market: other && (plain ? bare(other[0]) : other[0]), known: ok && !!providerOf(symbol)?.events && plain !== 'index', plain }, err: null })
        clearTimeout(soon)
        if (plain === 'lost') soon = setTimeout(() => void go(), 2e4)
      } catch (e) { if (!off) set(x => (x.s === symbol && x.d ? x : { s: symbol, d: null, err: e as FeedError })) }
    }
    void go()
    const t = setInterval(() => { if (!document.hidden) void go() }, 5 * 6e4)
    return () => { off = true; clearInterval(t); clearTimeout(soon) }
  }, [symbol, n])
  return { ...(st.s === symbol ? st : { d: null, err: null }), retry: () => again(x => x + 1) }
}

/** The part of the page to show first, when a request asked for one. */
export const section = { symbol: '', part: '', heard: new Set<() => void>(), show(symbol: string, part: string) { this.symbol = symbol; this.part = part; this.heard.forEach(f => f()) } }

/** Show a stretch of time on the daily chart. */
function openAt(symbol: string, from: number, to: number) {
  const S = useStore.getState(), c = activeCell(S)
  if (S.replay.on || S.replay.picking) stopReplay()
  if (c.symbol !== symbol) S.setSymbol(symbol)
  if (c.interval !== '1D') S.setInterval('1D')
  wanted.set(c.id, [from, to, 0])
  S.set({ view: 'charts' })
}

/* ------------------------------------------------------------ plots */

export const date = (t: number, day = true) => new Date(t).toLocaleDateString(undefined, { timeZone: 'UTC', ...(day ? { day: 'numeric' } : {}), month: 'short', year: 'numeric' })
/** Round steps for an axis, at most about `n`. */
export function steps(a: number, b: number, n = 4): number[] { const raw = (b - a) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw)!, out: number[] = []; for (let v = Math.ceil(a / s) * s; v <= b + s * 1e-9; v += s) out.push(+v.toPrecision(12)); return out }
/** The same for a scale on which equal percentages are equally long. */
export function logSteps(a: number, b: number): number[] { const out: number[] = []; for (let p = Math.floor(Math.log10(a)); p <= Math.ceil(Math.log10(b)); p++) for (const k of [1, 2, 5]) { const v = k * 10 ** p; if (v >= a && v <= b) out.push(v) } const e = Math.ceil(out.length / 6); return out.filter((_, i) => i % e === 0) }
function useWidth() {
  const ref = useRef<HTMLElement>(null), [w, set] = useState(480)
  useEffect(() => { const o = new ResizeObserver(e => set(Math.max(200, e[0].contentRect.width))); if (ref.current) o.observe(ref.current); return () => o.disconnect() }, [])
  return [ref, w] as const
}
export interface Line { name: string; v: (number | null)[]; color: string; /** thin and in the background */ faint?: boolean; width?: number }
/** Lines over the same points, with the values under the pointer in the heading. */
export function Plot({ title, lines, x, log, H = 190, y, tick, area, zero, mark, children }: { title: string; lines: Line[]; /** label of a point */ x: (i: number) => string; log?: boolean; H?: number; y: (v: number) => string; /** points that get a label below */ tick: (n: number) => { i: number; t: string }[]; /** fill down from zero */ area?: boolean; zero?: boolean; /** upright line at this point */ mark?: number; children?: React.ReactNode }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null), n = Math.max(...lines.map(l => l.v.length)), main = lines.filter(l => !l.faint), R0 = 8, B = 18, T = 6, end = main[0] ? main[0].v.reduce<number>((m, v, i) => (v !== null && Number.isFinite(v) ? i : m), n - 1) : n - 1
  const all = lines.flatMap(l => l.v).filter((v): v is number => v !== null && Number.isFinite(v)), lo0 = Math.min(...all), hi0 = Math.max(...all), lo = log ? lo0 : Math.min(lo0, zero ? 0 : lo0), hi = Math.max(hi0, zero ? 0 : hi0), pad = log ? 0 : (hi - lo) * 0.04 || 1
  const f = (v: number) => (log ? Math.log(v) : v), a = f(log ? lo * 0.97 : area ? lo - pad : lo - pad), b = f(log ? hi * 1.03 : area ? 0 : hi + pad), ys = (log ? logSteps(lo, hi) : steps(area ? lo : lo - pad, area ? 0 : hi + pad)).filter(v => f(v) >= a && f(v) <= b), L = 10 + Math.max(...ys.map(v => y(v).length), 2) * 6.2
  const W = Math.max(60, w - L - R0), X = (i: number) => L + (n > 1 ? (i * W) / (n - 1) : 0), Y = (v: number) => T + (H - B - T) * (1 - (f(v) - a) / (b - a || 1)), k = at ?? end
  const path = (v: Line['v']) => { let d = '', pen = false; v.forEach((q, i) => { if (q === null || !Number.isFinite(q)) { pen = false; return } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(q).toFixed(1)}`; pen = true }); return d }
  // The last known value before the pointer, where a line has a gap.
  const val = (l: Line) => { const v = l.v[k]; return v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : y(v) }
  return <figure className="days" ref={ref as React.Ref<HTMLElement>}>
    <figcaption><b>{title}</b>{children}<span className="key">{main.map(l => <span key={l.name}>{main.length > 1 && <i style={{ background: l.color }} />}{main.length > 1 ? `${l.name} ` : ''}<b>{val(l)}</b></span>)}<span className="mut">{x(k)}</span></span></figcaption>
    <svg width={w} height={H} role="img" aria-label={`${title}. ${main.map(l => `${l.name}: ${val(l)}`).join(', ')}, ${x(k)}`} onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - L) / W) * (n - 1))))) }} onPointerLeave={() => setAt(null)}>
      {ys.map(v => <g key={v}><line x1={L} x2={L + W} y1={Y(v)} y2={Y(v)} className="gl" /><text x={L - 6} y={Y(v) + 3.5} textAnchor="end">{y(v)}</text></g>)}
      {tick(Math.max(2, Math.floor(W / 64))).map(q => <text key={q.i} x={Math.min(L + W - 12, Math.max(L + 10, X(q.i)))} y={H - 4} textAnchor="middle">{q.t}</text>)}
      {mark !== undefined && <line x1={X(mark)} x2={X(mark)} y1={T} y2={H - B} className="ch" strokeDasharray="3 3" />}
      {lines.map((l, i) => (l.faint ? <path key={i} d={path(l.v)} fill="none" stroke={l.color} strokeWidth={1} opacity={0.35} /> : null))}
      {area && main[0] && <path d={`${path(main[0].v)}L${X(n - 1).toFixed(1)} ${Y(0)}L${X(0)} ${Y(0)}Z`} fill={main[0].color} opacity={0.16} />}
      {main.map((l, i) => <path key={i} d={path(l.v)} fill="none" stroke={l.color} strokeWidth={l.width ?? 1.75} strokeLinejoin="round" />)}
      {at !== null && <line x1={X(at)} x2={X(at)} y1={T} y2={H - B} className="ch" />}
      {main.map((l, i) => { const v = l.v[k]; return v !== null && v !== undefined && Number.isFinite(v) ? <circle key={i} cx={X(k)} cy={Y(v)} r={3.5} fill={l.color} className="pt" /> : null })}
    </svg>
  </figure>
}
/** Labels for an axis of time: years, or months when it is short. */
export const times = (t: number[]) => (n: number) => {
  const short = t[t.length - 1] - t[0] < 800 * 864e5, key = (x: number) => { const d = new Date(x); return short ? d.getUTCFullYear() * 12 + d.getUTCMonth() : d.getUTCFullYear() }, at = t.flatMap((x, i) => (i && key(x) !== key(t[i - 1]) ? [{ i, k: key(x), t: short ? new Date(x).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', ...(new Date(x).getUTCMonth() === 0 ? { year: 'numeric' } : {}) }) : String(new Date(x).getUTCFullYear()) }] : []))
  const e = Math.ceil(at.length / n), s = e <= 1 ? 1 : short ? ([2, 3, 4, 6, 12].find(q => q >= e) ?? 12) : ([2, 5, 10, 20].find(q => q >= e) ?? 20)
  return at.filter(q => q.k % s === 0)
}
/** Upright bars around zero, with the exact value under each pointer. */
export function Columns({ title, rows, y, H = 150, note }: { title: string; rows: { k: string; v: number; tip: string; strong?: boolean }[]; y: (v: number) => string; H?: number; note?: (i: number) => string }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null), lo = Math.min(0, ...rows.map(r => r.v)), hi = Math.max(0, ...rows.map(r => r.v)), ys = steps(lo, hi, 3), L = 10 + Math.max(...ys.map(v => y(v).length)) * 6.2, W = w - L - 4, B = note ? 32 : 18, Y = (v: number) => 6 + (H - B - 10) * (1 - (v - lo) / (hi - lo || 1)), s = W / rows.length, e = Math.ceil(34 / s)
  return <figure className="days" ref={ref as React.Ref<HTMLElement>}>
    <figcaption><b>{title}</b><span className="key"><span className="mut">{at !== null ? rows[at].tip : ''}</span></span></figcaption>
    <svg width={w} height={H} role="img" aria-label={`${title}. ${rows.map(r => r.tip).join('. ')}`} onPointerMove={q => { const r = q.currentTarget.getBoundingClientRect(), i = Math.floor((q.clientX - r.left - L) / s); setAt(i >= 0 && i < rows.length ? i : null) }} onPointerLeave={() => setAt(null)}>
      {ys.map(v => <g key={v}><line x1={L} x2={L + W} y1={Y(v)} y2={Y(v)} className={v ? 'gl' : 'ch'} /><text x={L - 6} y={Y(v) + 3.5} textAnchor="end">{y(v)}</text></g>)}
      {rows.map((r, i) => { const a = Y(Math.max(0, r.v)), h = Math.max(1, Math.abs(Y(r.v) - Y(0))); return <g key={r.k} opacity={at === null || at === i ? 1 : 0.55}><rect x={L + i * s + Math.max(1, s * 0.14)} width={Math.max(1, s - 2 * Math.max(1, s * 0.14))} y={a} height={h} rx={Math.min(3, s / 5)} fill={r.v < 0 ? 'var(--down)' : 'var(--up)'} fillOpacity={r.strong ?? true ? 1 : 0.55} />{i % e === 0 && <text x={L + (i + 0.5) * s} y={H - B + 14} textAnchor="middle">{r.k}</text>}{note && i % e === 0 && <text x={L + (i + 0.5) * s} y={H - 4} textAnchor="middle">{note(i)}</text>}</g> })}
    </svg>
  </figure>
}

/* ------------------------------------------------------------ parts */

const AGO: { v: string; label: string; months: number }[] = [{ v: '1', label: '1Y', months: 12 }, { v: '5', label: '5Y', months: 60 }, { v: '10', label: '10Y', months: 120 }, { v: 'all', label: 'All', months: 0 }]
/** What 10,000 became, in the stock and in the market. */
function Growth({ d, name, other }: { d: Data; name: string; other: string }) {
  const [ago, setAgo] = useState('10'), { me, market } = d
  const p = useMemo(() => {
    const b = me.bars, last = b[b.length - 1].t, m = AGO.find(x => x.v === ago)!.months, a = Math.max(0, m ? R.barAt(b, R.monthsBack(last, m)) : 0), n = b.length - a, e = Math.max(1, Math.floor(n / 700)), at: number[] = []
    for (let i = b.length - 1; i >= a; i -= e) at.push(i)
    if (at[at.length - 1] !== a) at.push(a)
    at.reverse()
    // Both start on the first day that both have.
    const mk = at.map(i => (market ? R.barAt(market.bars, b[i].t) : -1)), s = mk.findIndex(j => j >= 0), fit = s >= 0 && market ? mk.map(j => (j < 0 ? null : (market.v[j] / market.v[mk[s]]) * (me.v[at[s]] / me.v[a]) * 10000)) : null
    return { t: at.map(i => b[i].t), mine: at.map(i => (me.v[i] / me.v[a]) * 10000), fit, late: s > 0 ? b[at[s]].t : 0 }
  }, [d, ago])
  const all = [...p.mine, ...(p.fit ?? [])].filter((v): v is number => v !== null), log = Math.max(...all) / Math.min(...all) > 6, k = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toPrecision(3)}M` : v >= 1000 ? `${+(v / 1000).toPrecision(3)}k` : String(+v.toPrecision(3)))
  return <div><Plot title="What 10,000 became" lines={[...(p.fit ? [{ name: other, v: p.fit, color: 'var(--c2)' }] : []), { name, v: p.mine, color: 'var(--c1)' }]} x={i => date(p.t[i])} y={k} log={log} tick={times(p.t)} H={230}><Seg label="Time" value={ago} onChange={setAgo} options={AGO.map(({ v, label }) => ({ v, label }))} /></Plot>
    <p className="note">{d.plain === 'index' ? `Without dividends on both sides, because an index does not count them.` : d.plain ? 'Without dividends on both sides for now, because they could not be loaded.' : me.ev.div.length ? 'With dividends put back into the same stock.' : d.known ? 'It pays no dividends.' : 'Without dividends, which are not known here.'}{log ? ' Equal distances are equal percentages.' : ''}{me.big.length ? ` ${paidOut(me.big)}` : ''}{p.late ? ` The ${other} starts in ${date(p.late, false)}, at the same value.` : ''}</p></div>
}

/** Names the payouts that were put back into the older prices. */
const paidOut = (big: Side['big']) => { const l = big.slice(-3).map(([t, a, p]) => `${share(a)} a share (${(p * 100).toFixed(0)}% of the price) in ${date(t, false)}`); return `Very large payments, such as a part of the company or money from a sale or a merger, are no falls. Older prices are lowered by them: ${l.join(', ')}${big.length > 3 ? ` and ${big.length - 3} before` : ''}.` }
function Returns({ d, name, other }: { d: Data; name: string; other: string }) {
  const { me, market } = d, last = me.bars[me.bars.length - 1].t, plain = useMemo(() => ta.from(me.bars, b => b.c), [me]), pays = me.ev.div.length > 0 && !d.plain
  const rows = R.SPANS.map(s => ({ s, a: R.gain(me.bars, plain, s.from(last), s.yearly), b: R.gain(me.bars, me.v, s.from(last), s.yearly), m: market ? R.gain(market.bars, market.v, s.from(last), s.yearly) : null })).filter(r => r.b !== null), c = (v: number | null) => <td className={cx('r', v !== null && tone(v))}>{v === null ? 'n/a' : pct(v, 1)}</td>
  return <section className="card"><h3>Returns</h3><p className="note">From three years on, percent a year.</p><div className="wide"><table className="tb one"><thead><tr><th /><th className="r">Price only</th>{pays && <th className="r">With dividends</th>}{market && <><th className="r">{other}</th><th className="r" title={`${name} minus the ${other}`}>Difference</th></>}</tr></thead>
    <tbody>{rows.map(r => <tr key={r.s.id}><td>{r.s.label}</td>{c(r.a)}{pays && c(r.b)}{market && <>{c(r.m)}{c(r.m === null ? null : r.b! - r.m)}</>}</tr>)}</tbody></table></div></section>
}

const M12 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** One decimal, and no minus before a zero. */
const one = (v: number) => (Math.abs(v) < 0.05 ? '0.0' : v.toFixed(1).replace('-', '−'))
function Months({ d }: { d: Data }) {
  const s = useMemo(() => R.seasons(d.me.bars, Date.now()), [d]), [all, setAll] = useState(false), rows = all ? s.years : s.years.slice(0, 10), odd = s.months.flatMap((m, i) => (m.odd ? [`${FULL[i]} (${pct(m.avg, 1)} on average)`] : [])), n = Math.max(...s.months.map(m => m.n))
  const cell = (v: number | null, k: number) => <td key={k} className="r" style={v === null ? undefined : { background: `color-mix(in srgb, var(${v < 0 ? '--down' : '--up'}) ${Math.round(Math.min(1, Math.abs(v) / 15) * 46)}%, transparent)` }}>{v === null ? '' : one(v)}</td>
  if (n < 3) return <section className="card" id="rep-months"><h3>Months of the year</h3><p className="note">The prices go back to {date(d.me.bars[0].t, false)}. That is too short to compare the months of the year.</p></section>
  return <section className="card" id="rep-months"><h3>Months of the year</h3>
    <Columns title={`Average of each month over ${n} years`} rows={s.months.map((m, i) => ({ k: M12[i], v: m.n ? m.avg : 0, strong: m.odd, tip: m.n ? `${FULL[i]}: ${pct(m.avg, 1)} on average, rose in ${Math.round((m.up / 100) * m.n)} of ${m.n} years` : `${FULL[i]}: n/a` }))} y={v => `${v.toFixed(v % 1 ? 1 : 0).replace('-', '−')}%`} note={i => (s.months[i].n ? `${Math.round(s.months[i].up)}%` : '')} />
    <p className="note">Below each month is the share of years in which it rose. {n < 10 ? 'There are too few years to judge any month.' : odd.length ? `${odd.join(' and ')} ${odd.length > 1 ? 'differ' : 'differs'} from the other months by more than luck would explain.` : 'No month differs from the others by more than luck would explain.'} A good month in the past says little about the next one: in our test on 471 companies, months that had been good for ten years were better than average again in 50.5 of 100 cases.</p>
    <div className="wide"><table className="tb yrs"><thead><tr><th>Year</th>{M12.map(m => <th key={m} className="r">{m}</th>)}<th className="r">Year</th></tr></thead><tbody>{rows.map(r => <tr key={r.y}><td>{r.y}</td>{r.m.map(cell)}<td className={cx('r strong', r.all !== null && tone(r.all))}>{r.all === null ? '' : one(r.all)}</td></tr>)}</tbody></table></div>
    {s.years.length > 10 && <button type="button" className="btn small" onClick={() => setAll(!all)}>{all ? 'Show ten years' : `Show all ${s.years.length} years`}</button>}
  </section>
}

function Falls({ d, symbol }: { d: Data; symbol: string }) {
  const b = d.me.bars, x = useMemo(() => {
    const c = ta.from(b, q => q.c), u = R.under(c), f = R.falls(c), e = Math.max(1, Math.floor(b.length / 600)), at: number[] = []
    // A point stands for the worst day around it, so that no fall is lost.
    for (let i = 0; i < b.length; i += e) { let m = i; for (let j = i; j < Math.min(b.length, i + e); j++) if (u[j] < u[m]) m = j; at.push(m) }
    if (at[at.length - 1] !== b.length - 1) at.push(b.length - 1)
    return { top: [...f].sort((p, q) => p.depth - q.depth).slice(0, 6), t: at.map(i => b[i].t), u: at.map(i => u[i]), deep: f.filter(q => q.depth <= -20), now: u[u.length - 1], high: u.filter(v => v > -5).length / u.length }
  }, [d]), back = x.deep.map(f => (f.back === null ? Infinity : b[f.back].t - b[f.from].t)).sort((p, q) => p - q), half = back[(back.length - 1) >> 1]
  return <section className="card" id="rep-falls"><h3>Falls</h3>
    <Plot title="Below the highest close so far" lines={[{ name: 'Below the top', v: x.u, color: 'var(--down)' }]} x={i => date(x.t[i])} y={v => `${Math.round(v)}%`.replace('-', '−')} tick={times(x.t)} area H={150} />
    <p className="note">{x.deep.length ? `It fell by a fifth or more ${x.deep.length === 1 ? 'once' : `${x.deep.length} times`} since ${new Date(b[0].t).getUTCFullYear()}.${back.length > 1 && Number.isFinite(half) ? ` In half of these cases it was back at the old height within ${R.lasted(half)}.` : ''} ` : `It never fell by a fifth since ${new Date(b[0].t).getUTCFullYear()}. `}On {Math.round(x.high * 100)}% of all days it was within 5% of its highest close.</p>
    <div className="wide"><table className="tb hov"><thead><tr><th className="r">Fall</th><th>From</th><th>Lowest</th><th>Back at the old height</th><th className="r">Took</th></tr></thead>
      <tbody>{x.top.map(f => <tr key={f.from} onClick={() => openAt(symbol, b[Math.max(0, f.from - 40)].t, b[Math.min(b.length - 1, (f.back ?? b.length - 1) + 40)].t)}><td className="r dn">{pct(f.depth, 1)}</td><td><button type="button" className="lnk" title="Show on the chart">{date(b[f.from].t)}</button></td><td>{date(b[f.low].t)}</td><td>{f.back === null ? <span className="mut">not yet</span> : date(b[f.back].t)}</td><td className="r">{R.lasted((f.back === null ? b[b.length - 1].t : b[f.back].t) - b[f.from].t)}</td></tr>)}</tbody></table></div>
  </section>
}

function Similar({ d, symbol }: { d: Data; symbol: string }) {
  const b = d.me.bars, m = useMemo(() => R.moments(b), [d])
  if (!m) return null
  const rose = Math.round((m.up / 100) * m.at.length)
  return <section className="card"><h3>Similar moments in the past</h3>
    <Plot title={`The last ${R.LOOK} days, and what followed when it looked like this before`} lines={[...m.paths.map(v => ({ name: '', v, color: 'var(--mut2)', faint: true })), { name: 'Now', v: [...m.now, ...Array<null>(R.NEXT).fill(null)], color: 'var(--c1)', width: 2.25 }]} x={i => (i === R.LOOK ? 'today' : i < R.LOOK ? `${R.LOOK - i} days ago` : `in ${i - R.LOOK} days`)} y={v => `${Math.round(v)}%`.replace('-', '−')} tick={() => [{ i: 0, t: `−${R.LOOK}` }, { i: R.LOOK / 2, t: `−${R.LOOK / 2}` }, { i: R.LOOK, t: 'Today' }, { i: R.LOOK + R.NEXT, t: `+${R.NEXT}` }]} mark={R.LOOK} zero H={200} />
    <p className="note">After these {m.at.length} moments the price was higher {R.NEXT} trading days later in {rose} cases, and the middle result was {pct(m.mid, 1)}. After any moment it was higher in {Math.round(m.any)}% of cases, with {pct(m.anyMid, 1)} in the middle. Only the shape was compared, so these moves can be much larger or smaller than the last one. Take it as a picture of what can happen, not as a forecast: in our test on 471 companies, such moments told rightly whether a stock would beat the market in 50.3 of 100 cases, like a coin.</p>
    <p className="chips" role="group" aria-label="Show one on the chart">{m.at.slice(0, 8).map(i => <button type="button" key={i} title="Show on the chart" onClick={() => openAt(symbol, b[Math.max(0, i - 90)].t, b[Math.min(b.length - 1, i + 60)].t)}>{date(b[i].t)}</button>)}</p>
  </section>
}

function Dividends({ d }: { d: Data }) {
  // A part of the company, or what its holders got for it in a merger, is no dividend.
  const { ev, bars, big } = d.me, c = bars[bars.length - 1].c, apart = big.filter(x => x[2] > 0.22), p = useMemo(() => payer(ev.div.filter(x => !apart.some(a => a[0] === x[0] && a[1] === x[1])), Date.now()), [d]), y = new Date().getUTCFullYear()
  if (!p) return <section className="card" id="rep-dividends"><h3>Dividends</h3><p className="note">{d.plain === 'index' ? 'An index itself pays nothing. Funds that hold its companies do, such as SPY for the S&P 500.' : d.plain || !d.known ? 'The dividends are not known here right now.' : `No dividend is known here since ${date(bars[0].t, false)}.`}</p></section>
  const often = { 12: 'Every month', 4: 'Every quarter', 2: 'Twice a year', 1: 'Once a year' }[p.often], rows = p.years.slice(-25)
  return <section className="card" id="rep-dividends"><h3>Dividends</h3>
    <dl className="facts two-c">{p.over ? <><dt>Last payment known here</dt><dd>{share(p.last[1])} on {date(p.last[0])}</dd></> : <><dt>Last year</dt><dd>{share(p.year)} a share, {((p.year / c) * 100).toFixed(2)}% of the price</dd><dt>Paid</dt><dd>{often}</dd><dt>Last one</dt><dd>{share(p.last[1])} for holders before {date(p.last[0])}</dd>{p.grew !== null && <><dt>Growth over five years</dt><dd className={tone(p.grew)}>{pct(p.grew, 1)} a year</dd></>}</>}</dl>
    {rows.length > 1 && <Columns title="Paid in each year, for one of today’s shares" rows={rows.map(([k, v]) => ({ k: String(k), v, strong: k < y, tip: `${k}: ${share(v)}${k === y ? ' so far' : ''}` }))} y={v => String(+v.toPrecision(3))} />}
    <p className="note">Before taxes. {lately(p, Date.now()) ? 'Nothing is known since then. It may have stopped, it may pay only now and then, or the source may have a gap, which happens with foreign companies. ' : ''}{apart.length ? `Not counted: ${apart.map(([t, a]) => `${share(a)} in ${date(t, false)}`).join(', ')}, a part of the company or a large payment that comes only once. ` : ''}{p.extra > 0 ? `${share(p.extra)} of the last year were special payments, on top of the usual ones.` : 'Special payments are included.'} A year can have one payment more or less, because the dates move.</p>
  </section>
}

/** All share splits, new shares and parts of the company that were handed out, the latest first. */
function Splits({ d, symbol }: { d: Data; symbol: string }) {
  const { ev: { split }, bars } = d.me, rows = [...split].reverse().slice(0, 12), n = split.reduce((x, s) => x * parted(symbol, s)[0], 1), first = split.find(s => parted(symbol, s)[0] !== 1), words = (x: [number, number]) => { const w = splitWords(symbol, x); return w[0].toUpperCase() + w.slice(1) }
  if (d.plain === 'index') return null
  return <section className="card" id="rep-splits"><h3>Share splits</h3>
    {rows.length ? <><ul className="whens">{rows.map(x => <li key={x[0]}><button type="button" className="lnk" title="Show on the chart" onClick={() => openAt(symbol, x[0] - 180 * 864e5, x[0] + 120 * 864e5)}>{date(x[0])}</button><span>{words(x)}</span></li>)}</ul>
      <p className="note">{split.length > rows.length ? `And ${split.length - rows.length} before. ` : ''}{first && Math.abs(n - 1) > 1e-3 ? `One share from before ${date(first[0])} is ${+n.toPrecision(4)} today. ` : ''}Older prices and dividends already count {split.some(x => parted(symbol, x)[1] > 1) ? 'all of this' : 'this'}, so none of these days looks like a fall.</p></>
      : <p className="note">{d.known ? `No share split is known here since ${date(bars[0].t, false)}.` : 'The splits are not known here right now.'}</p>}
  </section>
}

/* ------------------------------------------------------------ page */

export function ReportPage() {
  const symbol = useStore(s => activeCell(s).symbol), sim = symbol.startsWith('SIM:'), { d, err, retry } = useReport(symbol), { d: st } = useStudy(!isFormula(symbol), sim), name = useName(symbol) || label(symbol), age = useAge(symbol), S = useStore.getState(), y = yard(symbol), other = y?.name ?? 'market'
  const mark = st && st.sim === sim ? st.marks.get(symbol) : undefined, q = st && st.sim === sim ? st.q.get(symbol) : undefined
  const words = useMemo(() => (d ? R.story({ name, bars: d.me.bars, value: d.me.v, market: d.market ? { name: other, bars: d.market.bars, value: d.market.v } : undefined, pays: payer(d.me.ev.div, Date.now()), plain: !!d.plain, paysKnown: d.known && (q?.sector !== undefined || d.me.ev.div.length > 0), fmt: near }) : []), [d, name, q])
  const k = useMemo(() => { if (!d) return null; const b = d.me.bars, c = ta.from(b, x => x.c), u = usual(c)[c.length - 1]; return { r: R.risk(b, d.market?.bars), u, to: u > 0 ? range(c[c.length - 1], u, 20, true) : null, b } }, [d])
  const study = !!mark
  const [, hear] = useReducer((x: number) => x + 1, 0)
  useEffect(() => { section.heard.add(hear); return () => void section.heard.delete(hear) }, [])
  useEffect(() => {
    if (section.symbol !== symbol) section.part = ''
    if (!d || !section.part || (section.part === 'like' && !study)) return
    // The plots take their width first, which moves what is below them.
    const t = setTimeout(() => { const e = document.getElementById(`rep-${section.part}`); section.part = ''; e?.scrollIntoView({ block: 'start' }) }, 120)
    return () => clearTimeout(t)
  })
  const test = new Map(st?.m.trial.rules.map(r => [r.id, r]))
  return <main className="view">
    <div className="vbar"><button type="button" className="btn sym1" title="Choose another stock (Ctrl + K)" onClick={() => S.set({ modal: { k: 'search', for: 'symbol' } })}><Icon n="search" size={15} />{label(symbol)}</button>
      <button type="button" className="btn ghost" onClick={() => S.set({ view: 'charts' })}><Icon n="candles" size={15} />Open the chart</button><span className="grow" />{sim ? <span className="note">Simulated company and prices</span> : age && <span className="note">Prices from {age}</span>}</div>
    {d && k ? <div className="scroll mkt" key={symbol}>
      <div className="split" id="rep-top"><section className="lede"><h2>{name}</h2>{q?.sector && <p className="note">{q.sector}{q.cap ? `, ${big(q.cap)} market value` : ''}</p>}{words.map((l, i) => <p key={i}>{l}</p>)}{k.to && <p>Judged by how much it usually moves, it ends the next 20 trading days between {near(k.to[0])} and {near(k.to[3])} in 8 of 10 cases.</p>}</section>
        <section className="card"><Growth d={d} name={label(symbol)} other={other} /></section></div>
      <div className="tiles figs">
        {mark?.k !== undefined && <div className="tile"><small>Strength among all companies</small><Strength k={mark.k} /></div>}
        <div className="tile"><small>Size of its moves over a year</small><b>{Number.isFinite(k.r.vol) ? `${k.r.vol.toFixed(0)}%` : 'n/a'}</b></div>
        {k.r.beta !== null && <div className="tile" title={`How far it moved for each percent of the ${other}, over the last year`}><small>Moves for 1% of the market</small><b>{k.r.beta.toFixed(2).replace('-', '−')}%</b></div>}
        {k.r.corr !== null && <div className="tile" title="1 means always together, 0 means independent"><small>How closely with the market</small><b>{k.r.corr.toFixed(2).replace('-', '−')}</b></div>}
        <div className="tile"><small>Best day, {date(k.b[k.r.best].t)}</small><b className="up">{pct((k.b[k.r.best].c / k.b[k.r.best - 1].c - 1) * 100, 1)}</b></div>
        <div className="tile"><small>Worst day, {date(k.b[k.r.worst].t)}</small><b className="dn">{pct((k.b[k.r.worst].c / k.b[k.r.worst - 1].c - 1) * 100, 1)}</b></div>
        <div className="tile"><small>Days that rose</small><b>{k.r.up.toFixed(0)}%</b></div>
      </div>
      <div className="cols"><div className="pile"><Returns d={d} name={label(symbol)} other={other} />
        {mark && mark.sig.length > 0 && <section className="card"><h3>Signals of the last days</h3><p className="note">With their record on all companies, not only this one.</p><table className="tb hov"><tbody>{mark.sig.map(([id, ago]) => { const r = ruleById.get(id), rec = test.get(id); return r && <tr key={id} onClick={() => openSignal(symbol, id)}><td title={r.text}><span className={r.dir > 0 ? 'up' : 'dn'} aria-label={r.dir > 0 ? 'Bullish' : 'Bearish'}>{r.dir > 0 ? '▲' : '▼'}</span> <button type="button" className="lnk">{r.name}</button></td><td className="mut">{ago ? `${ago} ${ago === 1 ? 'day' : 'days'} before` : 'Latest day'}</td><td className={cx('vd', rec?.ok === 2 && 'on')}>{rec ? `${verdict(rec)} ${since(rec)}` : ''}</td></tr> })}</tbody></table></section>}
        </div><Dividends d={d} />
        {mark && !mark.like && <section className="card" id="rep-like"><h3>Moves most like it</h3><p className="note">{q?.cap ? 'No company moved much like it over the last year, once the move of the whole market is taken out.' : 'This is worked out for companies only, not for funds and indices.'}</p></section>}
        {mark?.like && <section className="card" id="rep-like"><h3>Moves most like it</h3><p className="note">Over the last year, once the move of the whole market is taken out. 100 would be always together.</p><table className="tb hov"><tbody>{mark.like.map(([s, v]) => { const id = idOf(s), t = st!.q.get(id); return <tr key={s} onClick={() => S.setSymbol(id)}><td><button type="button" className="lnk"><b>{label(id)}</b><small>{t?.name}</small></button></td><td className={cx('r', t && tone(t.chg))}>{t ? pct(t.chg) : ''}</td><td className="r">{v}</td></tr> })}</tbody></table>
          <button type="button" className="btn small" onClick={() => { const c = activeCell(S), colors = ['#ff9800', '#2962ff', '#ab47bc']; S.cell(c.id, { mode: 'pct', compares: mark.like!.slice(0, 3).map(([s], i) => ({ symbol: idOf(s), color: colors[i] })) }); S.set({ view: 'charts' }) }}>Compare the first three in a chart</button></section>}
      </div>
      <Splits d={d} symbol={symbol} />
      <Months d={d} />
      <div className="cols"><Falls d={d} symbol={symbol} /><Similar d={d} symbol={symbol} /></div>
      <p className="note end">Everything here is worked out from past daily prices. It is not financial advice.</p>
    </div>
    : err ? <Empty title="No report">{err.message} {err.kind === 'setup' ? <button type="button" className="btn small" onClick={() => S.set({ modal: { k: 'search', for: 'symbol' } })}>Choose a stock</button> : <button type="button" className="btn small" onClick={retry}>Try again</button>}{!DEMO && err.kind !== 'setup' && <button type="button" className="btn small" onClick={() => S.set({ modal: { k: 'search', for: 'symbol' } })}>Choose another stock</button>}</Empty>
    : <div className="state"><span className="spin" />Loading all daily prices of {label(symbol)}</div>}
  </main>
}
