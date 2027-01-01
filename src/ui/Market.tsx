import { useEffect, useMemo, useRef, useState } from 'react'
import { FeedError, label } from '../data/feed'
import { idOf, loadStudy, type Study } from '../data/market'
import { brief } from '../engine/brief'
import { range, ruleById, RULES, type Mark, type Tested } from '../engine/study'
import { activeCell, DEMO, useStore } from '../state/store'
import { Icon } from './icons'
import { cx, Empty, IconBtn, pct, px, Seg, tone } from './kit'

/** Show one signal on the daily chart of a stock. */
export function openSignal(symbol: string, rule?: string) {
  const S = useStore.getState()
  S.setSymbol(symbol); S.setInterval('1D')
  if (rule) { const i = activeCell(useStore.getState()).inds.find(x => x.id === 'auto_rules'); if (i) S.ind(i.uid, { params: { ...i.params, rule }, hidden: false }); else S.addInd('auto_rules', { rule }) }
  S.set({ view: 'charts' })
}
/** The latest study, looked for again every few minutes. */
export function useStudy(on: boolean, sim: boolean) {
  const [st, set] = useState<{ d: Study | null; err: FeedError | null }>({ d: null, err: null }), [n, again] = useState(0)
  useEffect(() => {
    if (!on) return
    let off = false
    const go = () => loadStudy(sim).then(d => { if (!off) set({ d, err: null }) }, e => { if (!off) set(x => (x.d ? x : { d: null, err: e as FeedError })) })
    set({ d: null, err: null }); void go()
    const t = setInterval(() => { if (!document.hidden) void go() }, 5 * 6e4)
    return () => { off = true; clearInterval(t) }
  }, [on, sim, n])
  return { ...st, retry: () => again(x => x + 1) }
}
export const verdict = (r: Tested) => (r.ok === 1 ? 'Held up' : r.ok === -1 ? 'Did the opposite' : r.n < 100 ? 'Too rare to judge' : 'No better than chance')
/** A calculated price, without more decimals than prices have. */
export const near = (p: number) => px(p, p < 1 ? 4 : 2)
const ago = (k: number, open: boolean) => (k ? (k === 1 ? '1 day before' : `${k} days before`) : open ? 'Today so far' : 'Latest day')
const Sym = ({ s, d, rule }: { s: string; d: Study; rule?: string }) => <button type="button" className="lnk" onClick={e => { e.stopPropagation(); openSignal(s, rule) }}><b>{label(s)}</b><small>{d.q.get(s)?.name}</small></button>
/** Strength from 1 to 99 as a small bar. */
export const Strength = ({ k }: { k?: number }) => (k === undefined ? <span className="mut">n/a</span> : <span className="str" title={`Stronger than ${k}% of the other companies`}><i><u style={{ width: `${k}%` }} /></i><span className="n">{k}</span></span>)

/* ------------------------------------------------------------ small charts */

const date = (t: number) => new Date(t).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
/** Lines or paired columns over the same days, with the values under the pointer. */
function Days({ t, rows, max, unit = '', kind, title }: { t: number[]; rows: { name: string; v: number[]; color: string }[]; max: number; unit?: string; kind: 'line' | 'bars'; title: string }) {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(480), [at, setAt] = useState<number | null>(null), H = 150, L = 30, B = 18, n = t.length, k = at ?? n - 1
  useEffect(() => { const o = new ResizeObserver(e => setW(e[0].contentRect.width)); if (ref.current) o.observe(ref.current); return () => o.disconnect() }, [])
  const W = Math.max(60, w - L - 6), x = (i: number) => L + (n > 1 ? (i * W) / (n - 1) : 0), mid = (H - B) / 2, y = (v: number) => (kind === 'line' ? 6 + (H - B - 6) * (1 - v / max) : v), month = t.flatMap((q, i) => (i && new Date(q).getUTCMonth() !== new Date(t[i - 1]).getUTCMonth() ? [i] : [])), step = Math.ceil(month.length / Math.max(2, Math.floor(W / 64)))
  return <figure className="days" ref={ref}>
    <figcaption><b>{title}</b><span className="key">{rows.map(r => <span key={r.name}><i style={{ background: r.color }} />{r.name} <b>{r.v[k]}{unit}</b></span>)}<span className="mut">{n ? date(t[k]) : ''}</span></span></figcaption>
    <svg width={w} height={H} role="img" aria-label={`${title}. Latest: ${rows.map(r => `${r.name} ${r.v[n - 1]}${unit}`).join(', ')}`} onPointerMove={e => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left - L) / W) * (n - 1))))) }} onPointerLeave={() => setAt(null)}>
      {kind === 'line' ? [0, 50, 100].map(v => <g key={v}><line x1={L} x2={L + W} y1={y(v)} y2={y(v)} className="gl" /><text x={L - 5} y={y(v) + 3.5} textAnchor="end">{v}</text></g>) : <line x1={L} x2={L + W} y1={mid} y2={mid} className="gl" />}
      {month.filter((_, i) => i % step === 0).map(i => <text key={i} x={x(i)} y={H - 4} textAnchor="middle">{new Date(t[i]).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short' })}</text>)}
      {rows.map((r, j) => (kind === 'line' ? <path key={r.name} d={r.v.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')} fill="none" stroke={r.color} strokeWidth={2} strokeLinejoin="round" />
        : <g key={r.name} fill={r.color}>{r.v.map((v, i) => { const h = ((mid - 4) * Math.min(v, max)) / max; return v > 0 && <rect key={i} x={x(i) - Math.max(1, W / n - 1) / 2} width={Math.max(1, W / n - 1)} y={j ? mid + 1 : mid - 1 - h} height={h} /> })}</g>))}
      {at !== null && <line x1={x(at)} x2={x(at)} y1={0} y2={H - B} className="ch" />}
      {kind === 'line' && rows.map(r => <circle key={r.name} cx={x(k)} cy={y(r.v[k])} r={3.5} fill={r.color} className="pt" />)}
    </svg>
  </figure>
}
/** Average result with its margin of error. If the line crosses the middle, luck explains it. */
function Margin({ r, M }: { r: Tested; /** the largest value of the scale, the same for every row */ M: number }) {
  const W = 132, x = (v: number) => W / 2 + (Math.max(-M, Math.min(M, v)) / M) * (W / 2 - 5)
  if (!Number.isFinite(r.x[1]) || r.n < 100) return null
  return <svg className="mg" width={W} height={18} role="img" aria-label={`Between ${pct(r.x[1] - 2 * r.se)} and ${pct(r.x[1] + 2 * r.se)}`}><line x1={W / 2} x2={W / 2} y1={0} y2={18} className="gl" /><line x1={x(r.x[1] - 2 * r.se)} x2={x(r.x[1] + 2 * r.se)} y1={9} y2={9} className={cx('ci', r.ok !== 0 && 'on')} /><circle cx={x(r.x[1])} cy={9} r={4} className={cx('ci', r.ok !== 0 && 'on')} /></svg>
}

/* ------------------------------------------------------------ today */

function Tile({ s, d }: { s: string; d: Study }) {
  const t = d.q.get(s), m = d.marks.get(s)
  if (!t) return null
  return <button type="button" className="tile" onClick={() => openSignal(s)}><small>{t.name}</small><b>{px(t.price)}</b><span className={tone(t.chg)}>{pct(t.chg)}</span>{m?.a[1] !== null && m && <small>{m.a[1] ? 'Above' : 'Below'} its 200-day average</small>}</button>
}
const List = ({ title, note, head, rows, none }: { title: string; note: string; head: string; rows: React.ReactNode[]; none?: string }) => <section className="card"><h3>{title}</h3><p className="note">{note}</p>{rows.length ? <table className="tb hov"><thead><tr><th>Company</th><th className="r">Latest day</th><th className="r">{head}</th></tr></thead><tbody>{rows}</tbody></table> : <p className="note">{none}</p>}</section>

/** The person's own stocks, measured in the same way as the whole market. */
function Mine({ d }: { d: Study }) {
  const lists = useStore(s => s.lists), cur = useStore(s => s.list), l = lists.find(x => x.id === cur) ?? lists[0], test = new Map(d.m.trial.rules.map(r => [r.id, r]))
  const all = (l?.symbols ?? []).flatMap(s => { const t = d.q.get(s), x = d.marks.get(s); return t && x ? [{ s, t, x }] : [] }).sort((a, b) => Math.abs(b.x.z) - Math.abs(a.x.z)), up = all.filter(r => r.t.chg > 0).length, left = (l?.symbols.length ?? 0) - all.length
  if (!l) return null
  return <section className="card"><div className="chead"><h3>Your stocks</h3>{lists.length > 1 && <select className="in" aria-label="Watchlist" value={l.id} onChange={e => useStore.setState({ list: e.target.value })}>{lists.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}{all.length > 0 && <span className="note">{up} of {all.length} up</span>}</div>
    {all.length ? <div className="wide"><table className="tb hov"><thead><tr><th>Company</th><th className="r">Last</th><th className="r">Latest day</th><th className="r" title="The move against how far this stock moves on a usual day">Usual day</th><th className="r" title="Rise over the last year against the other companies, from 1 to 99">Strength</th><th className="r" title="Distance from the highest close of a year">From high</th><th className="sgh">Signals of 3 days</th><th className="r" title="Where the price ends in 8 of 10 cases, judged by how much it usually moves">Range in 20 days</th></tr></thead>
      <tbody>{all.map(({ s, t, x }) => { const g = range(t.price, x.u / 100, 20, true); return <tr key={s} onClick={() => openSignal(s)}><td><Sym s={s} d={d} /></td><td className="r">{px(t.price)}</td><td className={cx('r', tone(t.chg))}>{pct(t.chg)}</td><td className={cx('r', Math.abs(x.z) >= 2 && 'strong')}>{Math.abs(x.z).toFixed(1)}×</td><td className="r">{x.k === undefined ? '' : <Strength k={x.k} />}</td><td className="r">{pct(x.hi, 1)}</td>
        <td className="sgs">{x.sig.map(([id, k]) => { const r = ruleById.get(id), rec = test.get(id); return r && <button type="button" key={id} className={cx('lnk', !!rec?.ok && 'strong')} title={`${r.text} ${rec ? `All companies: ${verdict(rec).toLowerCase()}.` : ''}`} onClick={e => { e.stopPropagation(); openSignal(s, id) }}><span className={r.dir > 0 ? 'up' : 'dn'} aria-label={r.dir > 0 ? 'Bullish' : 'Bearish'}>{r.dir > 0 ? '▲' : '▼'}</span> {r.name}{k > 0 && <small> {ago(k, d.m.open)}</small>}</button> })}</td><td className="r">{near(g[0])} to {near(g[3])}</td></tr> })}</tbody></table></div>
    : <p className="note">{l.symbols.length ? 'None of the stocks in this list are among the collected companies.' : 'This list is empty. Add stocks in the watchlist beside the charts.'}</p>}
    {all.length > 0 && left > 0 && <p className="note">{left} more in this list {left === 1 ? 'is' : 'are'} not among the collected companies.</p>}
  </section>
}

function Today({ d }: { d: Study }) {
  const { m, q } = d, b = useMemo(() => brief(m, s => q.get(idOf(s)), m.marks.find(x => idOf(x.s) === d.index)?.s ?? '', near, s => label(idOf(s))), [d])
  const co = m.marks.filter(x => q.get(idOf(x.s))?.cap), chg = (x: Mark) => q.get(idOf(x.s))!.chg
  const odd = [...co].filter(x => Math.abs(x.z) >= 2).sort((a, c) => Math.abs(c.z) - Math.abs(a.z)).slice(0, 8), loud = [...co].filter(x => (x.rv ?? 0) >= 2).sort((a, c) => c.rv! - a.rv!).slice(0, 8), rank = co.filter(x => x.k !== undefined).sort((a, c) => c.k! - a.k! || (c.r[3] ?? 0) - (a.r[3] ?? 0)), br = m.breadth, top = Math.max(5, ...br.hi, ...br.lo)
  const year = (x: Mark) => (x.r[3] === null ? <span className="mut">new</span> : <span className={tone(x.r[3])}>{pct(x.r[3], 0)}</span>)
  const row = (x: Mark, v: React.ReactNode) => { const s = idOf(x.s); return <tr key={s} onClick={() => openSignal(s)}><td><Sym s={s} d={d} /></td><td className={cx('r', tone(chg(x)))}>{pct(chg(x))}</td><td className="r">{v}</td></tr> }
  return <div className="scroll mkt">
    <div className="split"><section className="lede"><h2>{b.title}</h2>{b.lines.map((l, i) => <p key={i}>{l}</p>)}</section>
      <section className="card"><Days title="Companies above their own average" t={br.t} kind="line" max={100} unit="%" rows={[{ name: '50 days', v: br.a50, color: 'var(--c1)' }, { name: '200 days', v: br.a200, color: 'var(--c2)' }]} /><Days title="Companies at a one-year high or low" t={br.t} kind="bars" max={top} rows={[{ name: 'High', v: br.hi, color: 'var(--up)' }, { name: 'Low', v: br.lo, color: 'var(--down)' }]} /></section></div>
    <div className="tiles">{[d.index, ...d.more].map(s => <Tile key={s} s={s} d={d} />)}</div>
    <Mine d={d} />
    <section className="card"><h3>Sectors</h3><div className="wide"><table className="tb"><thead><tr><th>Sector</th>{['1 day', '1 week', '1 month', '3 months', '1 year'].map(t => <th key={t} className="r">{t}</th>)}<th className="r" title="Share of its companies above their own 50-day average">Above 50-day average</th><th className="r">Companies</th></tr></thead>
      <tbody>{[...m.sectors].sort((a, c) => c.r[0] - a.r[0]).map(s => <tr key={s.name}><td>{s.name}</td>{s.r.map((v, i) => <td key={i} className={cx('r', tone(v))}>{pct(v, 1)}</td>)}<td className="r">{s.a50}%</td><td className="r mut">{s.n}</td></tr>)}</tbody></table></div><p className="note">Each company counts by its market value. Dividends are not included.</p></section>
    <div className="cols four">
      <List title="Unusual moves" note="At least twice as far as the stock moves on a usual day." head="Usual day" none="No company moved that far." rows={odd.map(x => row(x, `${Math.abs(x.z).toFixed(1)}×`))} />
      <List title="Unusual volume" note="Last finished day, at least twice the 20-day average." head="Volume" none="No company traded that much." rows={loud.map(x => row(x, `${x.rv!.toFixed(1)}×`))} />
      <List title="Strongest" note="Rise over the last year, recent months counting more." head="1 year" rows={rank.slice(0, 8).map(x => row(x, year(x)))} />
      <List title="Weakest" note="The same measure from the other end." head="1 year" rows={rank.slice(-8).reverse().map(x => row(x, year(x)))} />
    </div>
    <p className="note end">{m.ranks.months > 24 && `Does strength last? Over ${m.ranks.months} months, the strongest tenth did ${pct(m.ranks.top[0])} against the average company in the month that followed, and the weakest tenth ${pct(m.ranks.bottom[0])}. That is ${Math.abs(m.ranks.top[1]) >= 3 ? 'more than luck would explain' : 'too little to rule out luck'}, and today’s largest companies were picked with hindsight. `}Not financial advice.</p>
  </div>
}

/* ------------------------------------------------------------ signals now */

type Sort = 'rec' | 'str' | 'chg' | 'hi'
function Signals({ d, rule, setRule }: { d: Study; rule: string; setRule: (r: string) => void }) {
  const [when, setWhen] = useState<'0' | '2'>('0'), [dir, setDir] = useState<'all' | 'up' | 'dn'>('all'), [sector, setSector] = useState(''), [sort, setSort] = useState<Sort>('rec'), { m, q } = d, test = new Map(m.trial.rules.map(r => [r.id, r]))
  const rows = useMemo(() => m.marks.flatMap(x => { const t = q.get(idOf(x.s)); return t?.cap ? x.sig.map(([id, k]) => ({ x, t, k, r: ruleById.get(id)!, rec: test.get(id)! })) : [] }).filter(x => x.r && x.rec), [d])
  const shown = rows.filter(x => x.k <= +when && (dir === 'all' || (dir === 'up') === x.r.dir > 0) && (!rule || (rule === 'ok' ? x.rec.ok !== 0 : x.r.id === rule)) && (!sector || x.t.sector === sector))
    .sort((a, b) => (sort === 'str' ? (b.x.k ?? -1) - (a.x.k ?? -1) : sort === 'chg' ? b.t.chg - a.t.chg : sort === 'hi' ? b.x.hi - a.x.hi : Math.abs(b.rec.ok) - Math.abs(a.rec.ok)) || (b.t.cap ?? 0) - (a.t.cap ?? 0))
  const th = (k: Sort, t: string, tip: string, r = true) => <th className={cx(r && 'r')} aria-sort={sort === k ? 'descending' : undefined}><button type="button" title={tip} className={cx(sort === k && 'on')} onClick={() => setSort(k)}>{t}{sort === k && <Icon n="down" size={12} />}</button></th>
  return <>
    <div className="vbar">
      <Seg label="How new" value={when} onChange={setWhen} options={[{ v: '0', label: m.open ? 'Today so far' : 'Latest day' }, { v: '2', label: 'Last 3 days' }]} />
      <Seg label="Direction" value={dir} onChange={setDir} options={[{ v: 'all', label: 'All' }, { v: 'up', label: 'Bullish' }, { v: 'dn', label: 'Bearish' }]} />
      <select className="in" aria-label="Signal" value={rule} onChange={e => setRule(e.target.value)}><option value="">Every signal</option><option value="ok">Only those that stood out in the test</option>{[...new Set(RULES.map(r => r.group))].map(g => <optgroup key={g} label={g}>{RULES.filter(r => r.group === g).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>)}</select>
      <select className="in" aria-label="Sector" value={sector} onChange={e => setSector(e.target.value)}><option value="">All sectors</option>{m.sectors.map(s => <option key={s.name}>{s.name}</option>)}</select>
      <span className="grow" /><span className="note" role="status">{shown.length} signals</span>
    </div>
    <div className="scroll"><table className="tb hov scr"><thead><tr><th>Symbol</th><th>Signal</th>{th('rec', 'Record', 'Difference from the average company 20 days after this signal, on the past prices of all companies', false)}{th('str', 'Strength', 'Rise over the last year against the other companies, from 1 to 99')}<th className="r">Last</th>{th('chg', 'Change', 'Since the previous close')}{th('hi', 'From high', 'Distance from the highest close of a year')}<th className="r" title="Where the price ends in 8 of 10 cases, judged by how much it usually moves">Range in 20 days</th></tr></thead>
      <tbody>{shown.slice(0, 400).map(({ x, t, k, r, rec }) => { const g = range(t.price, x.u / 100, 20, true); return <tr key={`${x.s}${r.id}`} onClick={() => openSignal(t.symbol, r.id)}><td><Sym s={t.symbol} d={d} rule={r.id} /></td><td title={r.text}><span className={r.dir > 0 ? 'up' : 'dn'} aria-label={r.dir > 0 ? 'Bullish' : 'Bearish'}>{r.dir > 0 ? '▲' : '▼'}</span> {r.name}{k > 0 && <small> {ago(k, m.open)}</small>}</td><td><span className={cx('vd', rec.ok !== 0 && 'on')}>{verdict(rec)}</span>{rec.n >= 100 && <small> {pct(rec.x[1])}</small>}</td><td className="r"><Strength k={x.k} /></td><td className="r">{px(t.price)}</td><td className={cx('r', tone(t.chg))}>{pct(t.chg)}</td><td className="r">{pct(x.hi, 1)}</td><td className="r">{near(g[0])} to {near(g[3])}</td></tr> })}</tbody></table>
      {!shown.length && <Empty title="No such signal right now">{when === '0' ? 'Look at the last 3 days, or choose another signal.' : 'Choose another signal or sector.'}</Empty>}
      {shown.length > 400 && <p className="note">The first 400 are shown.</p>}</div>
  </>
}

/* ------------------------------------------------------------ the test */

function Test({ d, pick }: { d: Study; pick: (r: string) => void }) {
  const { trial: t, held } = d.m, rows = t.rules.map(r => ({ r, u: ruleById.get(r.id)! })).filter(x => x.u).sort((a, b) => Math.abs(b.r.ok) - Math.abs(a.r.ok) || Math.abs(b.r.t[1]) - Math.abs(a.r.t[1])), most = Math.max(0.5, ...rows.filter(x => x.r.n >= 100 && Number.isFinite(x.r.x[1])).map(x => Math.abs(x.r.x[1]) + 2 * x.r.se)), good = rows.filter(x => x.r.ok === 1).length, y = (x: number) => new Date(x).getUTCFullYear()
  return <div className="scroll mkt">
    <section className="lede"><h2>{good ? `${good} of ${rows.length} signals did what they promise` : `None of ${rows.length} signals did what they promise`}</h2>
      <p>Every signal was looked up on the daily prices of {t.stocks} companies from {y(t.from)} to {y(t.to)}. Each time, the stock was bought at the next open and sold 20 days later. What counts is the difference from the average company over the same days, because in a rising market every signal looks good.</p>
      <p>Most signals made no difference. That is worth knowing before you trade on one. Of those marked as held up, about one in ten may still be luck.</p>
      {!d.sim && <p>The size of moves is easier to judge than their direction. Since 2015 the expected range held {held.map(x => `${Math.round(x)}%`).join(', ').replace(/, ([^,]*)$/, ' and $1')} of moves after 1, 5, 20 and 60 days. The aim is 80%.</p>}
    </section>
    <div className="wide"><table className="tb hov scr"><thead><tr><th>Signal</th><th>Result</th><th title="Average difference after 20 days, with its margin of error. The upright line means no difference.">Against the average, 20 days</th><th className="r">5 days</th><th className="r">20 days</th><th className="r">60 days</th><th className="r" title="How often the price was higher after 20 days. In brackets: the average company on the same days">Price higher</th><th className="r" title="Difference after 20 days in the first and in the second half of the years">Early, late years</th><th className="r">Times seen</th></tr></thead>
      <tbody>{rows.map(({ r, u }) => <tr key={r.id} onClick={() => pick(r.id)}><td className="sg"><span className={u.dir > 0 ? 'up' : 'dn'} aria-label={u.dir > 0 ? 'Bullish' : 'Bearish'}>{u.dir > 0 ? '▲' : '▼'}</span> <button type="button" className="lnk">{u.name}</button><small>{u.text}</small></td><td><span className={cx('vd', r.ok !== 0 && 'on')}>{verdict(r)}</span></td><td><Margin r={r} M={most} /></td>{r.x.map((v, i) => <td key={i} className="r">{pct(v)}</td>)}<td className="r">{Number.isFinite(r.up) ? <>{r.up.toFixed(1)}% <span className="mut">({r.all.toFixed(1)}%)</span></> : 'n/a'}</td><td className="r mut">{pct(r.half[0])}, {pct(r.half[1])}</td><td className="r">{r.n.toLocaleString('en-US')}</td></tr>)}</tbody></table></div>
    <p className="note end">What this test cannot see: companies that failed or shrank are missing, because the list holds today’s largest. That flatters signals that buy after a fall. Trading costs, taxes and dividends are left out. A bearish signal that held up means the stock did worse than the average company, not that it fell. Past prices do not promise anything. Not financial advice.</p>
  </div>
}

/* ------------------------------------------------------------ page */

type Tab = 'today' | 'signals' | 'test'
export function MarketPage() {
  const [sim, setSim] = useState(DEMO), { d, err, retry } = useStudy(true, sim), [tab, setTab] = useState<Tab>('today'), [rule, setRule] = useState('')
  const when = d && (d.sim ? 'Simulated companies and prices' : `Prices from ${new Date(d.q.get(d.index)?.t ?? d.m.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`)
  return <main className="view">
    <div className="vbar"><Seg label="Part of the page" value={tab} onChange={setTab} options={[{ v: 'today', label: 'Today' }, { v: 'signals', label: 'Signals now' }, { v: 'test', label: 'Signal test' }]} /><span className="grow" />{when && <span className="note">{when}</span>}{!DEMO && sim && <button type="button" className="btn small" onClick={() => setSim(false)}>Back to real prices</button>}<IconBtn n="refresh" label="Load again" onClick={retry} /></div>
    {d ? tab === 'today' ? <Today d={d} /> : tab === 'signals' ? <Signals d={d} rule={rule} setRule={setRule} /> : <Test d={d} pick={r => { setRule(r); setTab('signals') }} />
    : err ? <Empty title="The market study is not available">{err.message} {err.kind !== 'setup' && <button type="button" className="btn small" onClick={retry}>Try again</button>} <button type="button" className="btn small" onClick={() => setSim(true)}>Use simulated data</button></Empty>
    : <div className="state"><span className="spin" />{sim ? 'Working through the simulated market' : 'Loading the market study'}</div>}
  </main>
}
