import { useEffect, useMemo, useRef, useState } from 'react'
import { allDays, eventsOf, label, searchSymbols, type FeedError } from '../data/feed'
import { exact, fits, nameOf } from '../data/names'
import type { SymbolInfo } from '../data/provider'
import { amount, apart, holding, mix, onDay, past, readDeals, splitsSince, type Asset, type Deal, type Holding, type Read, type Way } from '../engine/portfolio'
import { download } from '../state/share'
import { DEMO, NOSAVE, uid, useStore } from '../state/store'
import { useAge, useQuotes } from './hooks'
import { Icon } from './icons'
import { cx, Empty, Field, IconBtn, money, Num, pct, px, Seg, tone } from './kit'
import { useStudy } from './Market'
import { Columns, date, Plot, times, yard } from './Report'

/** Real and simulated prices do not belong into one sum. */
export const SRC = DEMO ? 'SIM' : 'STOCK', DAY = 864e5
const iso = (t: number) => new Date(t).toISOString().slice(0, 10), today = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) }
const count = (q: number) => q.toLocaleString('en-US', { maximumFractionDigits: 4 }), sum = (v: number) => Math.round(v).toLocaleString('en-US').replace('-', '−'), plus = (v: number) => (v > 0 ? '+' : '') + sum(v)

/* ------------------------------------------------------------ data */

const load = async (s: string): Promise<Asset> => { let lost = false; const [bars, ev] = await Promise.all([allDays(s), eventsOf(s).catch(() => { lost = true; return { div: [], split: [] } })]); return apart(s, { bars, ev, lost }) }
function useAssets(symbols: string[]) {
  const [have, set] = useState<ReadonlyMap<string, Asset>>(new Map()), [bad, setBad] = useState<ReadonlyMap<string, string>>(new Map()), key = symbols.join(), [n, again] = useState(0)
  useEffect(() => {
    let off = false, soon: ReturnType<typeof setTimeout> | undefined
    const go = async () => {
      const got = new Map<string, Asset>(), miss = new Map<string, string>()
      await Promise.all(symbols.map(async s => { try { got.set(s, await load(s)) } catch (e) { miss.set(s, (e as FeedError).message) } }))
      // What was there before is better than nothing when one answer fails.
      if (off) return
      set(was => new Map([...[...was].filter(([s]) => symbols.includes(s)), ...[...got].map(([s, a]): [string, Asset] => { const w = was.get(s); return [s, a.lost && w && !w.lost ? { ...a, ev: w.ev, lost: false } : a] })])); setBad(miss)
      clearTimeout(soon)
      if ([...got.values()].some(a => a.lost)) soon = setTimeout(() => void go(), 2e4)
    }
    void go()
    const t = setInterval(() => { if (!document.hidden) void go() }, 5 * 6e4)
    return () => { off = true; clearInterval(t); clearTimeout(soon) }
  }, [key, n])
  return { have, bad, lost: symbols.filter(s => have.get(s)?.lost), retry: () => again(x => x + 1) }
}
/** Prices of the time came in cents. Multiplied back from today's share, they have more decimals. */
const cents = (p: number) => +p.toFixed(p < 1 ? 4 : 2)
/** The bar of a day, or of the last trading day before it. */
const barOf = (a: Asset, t: number) => { let r = a.bars[0]; for (const b of a.bars) { if (b.t > t) break; r = b } return r }

/* ------------------------------------------------------------ entering */

/** Add a purchase, or a sale for a negative number. Without a price, the close of the day counts. The answer is what is wrong, or null. */
export async function enter(symbol: string, qty: number, price?: number, t = today()): Promise<string | null> {
  const a = await load(symbol).catch((e: FeedError) => e.message)
  if (typeof a === 'string') return a
  if (a.lost) return `The splits of ${label(symbol)} could not be loaded just now. Please try again.`
  if (!Number.isFinite(t) || t > today() + DAY || t < Date.UTC(1950, 0, 1)) return 'This day is not in the past.'
  const f = splitsSince(a.ev.split, t), b = a.bars.length && t >= a.bars[0].t ? barOf(a, t) : null, p = price ?? (b ? cents(b.c * f) : NaN), S = useStore.getState()
  if (!(p >= 0)) return `The price of ${label(symbol)} is not known for this day.${a.bars.length ? ` It starts on ${date(a.bars[0].t)}.` : ''} Enter what you paid.`
  const all = (more: Deal[]) => holding(symbol, [...S.deals.filter(d => d.symbol === symbol), ...more], a, today())
  if (qty < 0) { const h = holding(symbol, S.deals.filter(d => d.symbol === symbol && d.t <= t), a, t); if (-qty * f > h.qty * (1 + 1e-6)) return h.qty ? `You had ${count(h.qty / f)} shares of ${label(symbol)} on that day.` : `You had no shares of ${label(symbol)} on that day.` }
  const deal: Deal = { id: uid(), symbol, qty, price: +p.toPrecision(10), t }
  if (qty < 0 && !all([]).over && all([deal]).over) return `You have already entered a later sale of these shares of ${label(symbol)}.`
  S.set({ deals: [...S.deals, deal] })
  return null
}

interface Draft { symbol: string; side: 'buy' | 'sell'; n: number }
function Entry({ draft, done }: { draft: Draft; done: () => void }) {
  const [sym, setSym] = useState(draft.symbol), [q, setQ] = useState(draft.symbol ? label(draft.symbol) : ''), [found, setFound] = useState<SymbolInfo[]>([]), [side, setSide] = useState(draft.side), [qty, setQty] = useState(0), [price, setPrice] = useState(''), [day, setDay] = useState(iso(today())), [asset, setAsset] = useState<Asset | null>(null), [err, setErr] = useState(''), ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!draft.symbol) ref.current?.focus() }, [])
  useEffect(() => { let off = false; if (!q.trim() || sym) { setFound([]); return } const t = setTimeout(() => void searchSymbols(q.trim(), SRC).then(r => { if (!off) setFound(r.results.slice(0, 6)) }), 180); return () => { off = true; clearTimeout(t) } }, [q, sym])
  useEffect(() => { let off = false; setAsset(null); if (sym) load(sym).then(a => { if (!off) setAsset(a) }, e => { if (!off) setErr((e as FeedError).message) }); return () => { off = true } }, [sym])
  const t = Date.parse(`${day}T00:00:00Z`), b = asset?.bars.length && Number.isFinite(t) && t >= asset.bars[0].t ? barOf(asset, t) : null, f = asset ? splitsSince(asset.ev.split, t) : 1, close = b ? cents(b.c * f) : NaN, p = price.trim() ? amount(price) : close
  const far = b && price.trim() && Number.isFinite(p) && (p > b.h * f * 1.15 || p < b.l * f * 0.85)
  const pick = (s: SymbolInfo) => { setSym(s.id); setQ(label(s.id)); setErr('') }
  const add = () => {
    const first = !sym && found[0] ? found[0].id : sym
    if (!first) { setErr('Choose a stock first.'); return }
    if (!sym) { pick(found[0]); return }
    if (!(qty > 0)) { setErr('How many shares?'); return }
    if (price.trim() && !(p >= 0)) { setErr('The price is not a number.'); return }
    void enter(sym, side === 'sell' ? -qty : qty, price.trim() ? p : undefined, t).then(e => { if (e) setErr(e); else done() })
  }
  return <form className="card entry" onSubmit={e => { e.preventDefault(); add() }}>
    <div className="row wrap">
      <Seg label="Purchase or sale" value={side} onChange={setSide} options={[{ v: 'buy', label: 'Bought' }, { v: 'sell', label: 'Sold' }]} />
      <Field label="Stock"><input ref={ref} className="in" value={q} placeholder="Name or ticker" autoComplete="off" spellCheck={false} onChange={e => { setQ(e.target.value); setSym(''); setErr('') }} /></Field>
      <Field label="Shares"><Num value={qty} min={0} step="any" onChange={v => { setQty(v); setErr('') }} /></Field>
      <Field label="Day"><input type="date" className="in" value={day} max={iso(today())} onChange={e => { setDay(e.target.value); setErr('') }} /></Field>
      <Field label="Price of a share"><input className="in" inputMode="decimal" value={price} placeholder={Number.isFinite(close) ? px(close) : ''} onChange={e => { setPrice(e.target.value); setErr('') }} /></Field>
      <button type="submit" className="btn primary">Add</button><button type="button" className="btn ghost" onClick={done}>Close</button>
    </div>
    {found.length > 0 && !sym && <p className="chips" role="group" aria-label="Stocks found">{found.map(s => <button type="button" key={s.id} onClick={() => pick(s)}><b>{label(s.id)}</b> {s.name}</button>)}</p>}
    {err ? <p className="note warn" role="alert">{err}</p> : far ? <p className="note warn">On {date(b.t)} it traded between {px(b.l * f)} and {px(b.h * f)}. Enter what you paid for a share then, also if the shares were split later.</p>
      : sym && asset ? <p className="note">{nameOf(sym) || label(sym)}. {Number.isFinite(close) ? `Without a price, the close of ${date(b!.t)} counts: ${px(close)}.` : ''}{f !== 1 && Number.isFinite(close) ? ` One share of then is ${count(f)} shares today. That is taken care of.` : ''}</p> : null}
  </form>
}

/** “BRK.B” and “BRK/B” are BRK-B here, and “NASDAQ:AAPL” is AAPL. */
const known = (ticker: string) => ticker.replace(/^(?:NASDAQ|NYSE|NYSEARCA|ARCA|AMEX|BATS|CBOE|US):/, '').replace(/\.US$/, '').replace(/[./ ](?=[A-Z]$)/, '-').replace(/^(BRK|BF)(?=[AB]$)/, '$1-')
/** The simulated market makes up prices for every name, so there the list of companies decides. */
const real = async (ticker: string) => !DEMO || (await searchSymbols(ticker, SRC)).results.some(r => r.id === `${SRC}:${ticker}`)
/** The ticker of a company that is named in full, if there is only one. “Alphabet” has two kinds of shares, and “gold” is no company. */
const named = async (name: string) => { const r = (await searchSymbols(name, SRC).catch(() => null))?.results.filter(x => x.id.startsWith(`${SRC}:`)) ?? [], all = r.filter(x => exact(name, x) && !(x.alias && x.kind !== 'Stock')), one = all.length ? all : /\S \S/.test(name) ? r.filter(x => x.kind === 'Stock' && fits(name, x, r)) : []; return new Set(one.map(x => x.id)).size === 1 ? label(one[0].id) : undefined }
/** What the heading of a list does not have, and what counts in its place. */
const lacking = (r: Read) => `${r.lacks.includes('day') ? ' There is no column for the day of a purchase, so they count from today.' : ''}${r.lacks.includes('price') ? ` There is no column for the price of a share, so the close of the day counts.${r.cost ? ` “${r.cost}” is not used, because it can be the price of one share or of all.` : ''}` : ''}`

function Paste({ done }: { done: () => void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [lost, setLost] = useState<string[]>([]), [way, setWay] = useState<Way>(), r = useMemo(() => readDeals(text, way), [text, way]), S = useStore.getState(), file = useRef<HTMLInputElement>(null)
  const add = async () => {
    setBusy(true)
    const out: Deal[] = [], no: string[] = [], left: string[] = [], ok = new Map<string, { k: string; a: Asset | null }>(), get = async (k: string) => (await real(k) ? await load(`${SRC}:${k}`).catch(() => null) : null)
    await Promise.all([...new Map(r.deals.map(d => [d.ticker, d])).values()].map(async d => {
      let k = known(d.ticker), a = /\s/.test(k) ? null : await get(k)
      if (!a?.bars.length && d.name) { const n = await named(d.name); if (n) { k = n; a = await get(k) } }
      ok.set(d.ticker, { k, a })
    }))
    let turned = 0
    const fail = new Set<string>(), fine: { raw: string; deal: Deal }[] = []
    for (const d of r.deals) {
      const { k, a } = ok.get(d.ticker)!, t = d.t ?? today(), b = a?.bars.length && t >= a.bars[0].t ? barOf(a, t) : null, p = d.price ?? (b && a ? cents(b.c * splitsSince(a.ev.split, t)) : null)
      if (!a?.bars.length || p === null || t > today() + DAY) { fail.add(d.raw); no.push(`${d.name ?? d.ticker}${a?.bars.length ? (p === null ? ', no price for that day' : ', a day to come') : d.name ? ', no single stock has that name here' : ', not found here'}`) }
      else {
        const x = d.price === null || d.t === null ? { qty: d.qty, price: p } : onDay({ qty: d.qty, price: p }, b, splitsSince(a.ev.split, t))
        if (x.qty !== d.qty) turned++
        fine.push({ raw: d.raw, deal: { id: uid(), symbol: `${SRC}:${k}`, qty: +x.qty.toPrecision(12), price: +x.price.toPrecision(10), t } })
      }
    }
    // A row with a purchase and its sale is added as a whole or not at all.
    for (const x of fine) if (!fail.has(x.raw)) out.push(x.deal)
    for (const raw of fail) for (let i = r.deals.filter(d => d.raw === raw).length / (r.deals.some(d => d.raw === raw && d.trip) ? 2 : 1); i > 0; i--) left.push(raw)
    setBusy(false)
    if (out.length) { S.set({ deals: [...useStore.getState().deals, ...out] }); S.toast(`${out.length} ${out.length === 1 ? 'entry' : 'entries'} added.${turned ? ` ${turned === 1 ? 'One was' : `${turned} were`} in the number of shares after later splits, and ${turned === 1 ? 'is' : 'are'} kept in the shares of that day.` : ''}`) }
    // Only what is missing stays in the box, so that nothing is added twice. It is still read the way the whole file was.
    if (no.length || r.bad.length) { setWay(r.way); setText([...(r.heading ? [r.heading] : []), ...left, ...r.bad].join('\n')); setLost([...new Set(no)]) } else done()
  }
  return <section className="card entry"><Field label="One purchase or sale on each line: ticker, shares, price, day"><textarea className="in" rows={6} value={text} autoFocus spellCheck={false} placeholder={DEMO ? 'QUARTZ, 10, 210.50, 2023-05-01\nsold 4 QUARTZ at 320 on 2025-02-10' : 'AAPL, 10, 168.50, 2023-05-01\nsold 4 AAPL at 228 on 2025-02-10'} onPaste={e => { const b = e.currentTarget; if (b.selectionStart === 0 && b.selectionEnd === b.value.length) setWay(undefined) }} onChange={e => { setText(e.target.value); setLost([]); if (!e.target.value.trim()) setWay(undefined) }} /></Field>
    <p className="note" role="status">{text.trim() ? `${r.deals.length} read.${r.aside ? ` ${r.aside === 1 ? 'One row that is' : `${r.aside} rows that are`} no purchase and no sale ${r.aside === 1 ? 'is' : 'are'} left out. The page knows dividends and splits itself.` : ''}${r.held ? ` ${r.held === 1 ? 'One row' : `${r.held} rows`} of holdings ${r.held === 1 ? 'is' : 'are'} left out, because the file has the purchases too. If it does not go back to the first one, add the older ones yourself.` : ''}${r.deals.length ? lacking(r) : ''}${r.money.length ? ` Rows in ${r.money.join(' and ')} are not read, because the prices here are in US dollars.` : ''}` : 'A file from your broker works too if it has the columns Symbol or Name, Quantity, Price and Date. Without a price, the close of that day counts. Without a day, it counts from today.'}{r.bad.length ? ` Not understood: ${r.bad.slice(0, 3).map(b => `“${b.length > 90 ? `${b.slice(0, 90)}…` : b}”`).join(', ')}${r.bad.length > 3 ? ` and ${r.bad.length - 3} more` : ''}.` : ''}</p>
    {lost.length > 0 && <p className="note warn" role="alert">Left out: {lost.slice(0, 8).join('; ')}.</p>}
    <div className="row wrap"><button type="button" className="btn primary" disabled={!r.deals.length || busy} onClick={() => void add()}>{busy ? 'Looking them up' : 'Add'}</button><button type="button" className="btn" onClick={() => file.current?.click()}>Open a file</button><button type="button" className="btn ghost" onClick={done}>Close</button><input ref={file} type="file" accept=".csv,.txt,.tsv,text/plain,text/csv" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f && f.size < 2e6) void f.text().then(x => { setWay(undefined); setLost([]); setText(x) }) }} /></div>
  </section>
}

/** Purchases to try the page with. */
function example(): Deal[] {
  const y = new Date().getUTCFullYear(), d = (k: string, symbol: string, qty: number, t: number): Deal => ({ id: `ex-${k}`, symbol: `${SRC}:${symbol}`, qty, price: -1, t }), n = DEMO ? ['QUARTZ', 'HARBOR', 'MESA', 'BRIAR'] : ['AAPL', 'KO', 'JPM', 'XOM']
  return [d('1', n[0], 20, Date.UTC(y - 4, 2, 15)), d('2', n[1], 60, Date.UTC(y - 4, 8, 12)), d('3', n[2], 25, Date.UTC(y - 3, 5, 10)), d('4', n[3], 30, Date.UTC(y - 2, 1, 20)), d('5', n[0], -8, Date.UTC(y - 1, 6, 14))]
}

/* ------------------------------------------------------------ page */

export function PortfolioPage() {
  const deals = useStore(s => s.deals), S = useStore.getState(), [draft, setDraft] = useState<Draft | null>(null), [paste, setPaste] = useState(false), [view, setView] = useState<'value' | 'index'>('value'), [gone, setGone] = useState<Deal | null>(null), [busy, setBusy] = useState(false)
  const syms = useMemo(() => [...new Set(deals.map(d => d.symbol))].sort(), [deals]), y = yard(`${SRC}:`), { have, bad, lost, retry } = useAssets(useMemo(() => (syms.length ? [...new Set([...syms, y.id])] : []), [syms])), quotes = useQuotes(syms), { d: st } = useStudy(syms.length > 0, DEMO), age = useAge(y.id)
  const ready = syms.length > 0 && syms.every(s => have.has(s) || bad.has(s)), now = Date.now()
  const k = useMemo(() => {
    if (!ready) return null
    const own = deals.filter(d => have.get(d.symbol)?.bars.length), rows = syms.filter(s => have.get(s)?.bars.length).map(s => { const a = have.get(s)!, h = holding(s, own.filter(d => d.symbol === s), a, now), b = a.bars, c = b[b.length - 1].c; return { ...h, price: c, value: h.qty * c, bars: a.flat ?? b } }).sort((a, b) => b.value - a.value)
    const mk = have.get(y.id), p = past(own, s => have.get(s), mk), total = rows.reduce((s, r) => s + r.value, 0), m = mix(rows.map(r => ({ symbol: r.symbol, value: r.value, bars: r.bars })), mk?.bars)
    // Years without a dividend in between count as nothing, not as missing.
    const sums: Record<number, number> = {}, thisYear = new Date(now).getUTCFullYear(); for (const r of rows) for (const y in r.years) sums[y] = (sums[y] ?? 0) + r.years[y]
    const first = Math.min(...Object.keys(sums).map(Number)), years = Number.isFinite(first) ? Array.from({ length: thisYear - first + 1 }, (_, i) => [first + i, sums[first + i] ?? 0] as const).slice(-25) : []
    const odd = own.filter(d => { const a = have.get(d.symbol)!; return d.t >= a.bars[0].t && onDay(d, barOf(a, d.t), splitsSince(a.ev.split, d.t)).odd })
    return { rows, p, total, m, years, odd, gain: p ? total + p.sold + p.paid - p.bought : 0, div: rows.reduce((s, r) => s + r.div, 0), income: rows.reduce((s, r) => s + r.income, 0) }
  }, [have, deals, ready])
  const day = k?.p?.day ?? 0, over = k?.rows.filter(r => r.over) ?? []
  const sectors = useMemo(() => { const m = new Map<string, number>(); for (const r of k?.rows ?? []) if (r.value > 0) { const s = st?.q.get(r.symbol)?.sector ?? 'Other'; m.set(s, (m.get(s) ?? 0) + r.value) } return [...m].sort((a, b) => b[1] - a[1]) }, [k, st])
  const fill = async () => { setBusy(true); const e = example(), a = new Map(await Promise.all([...new Set(e.map(d => d.symbol))].map(async s => [s, await load(s).catch(() => null)] as const))); setBusy(false); S.set({ deals: e.flatMap(d => { const x = a.get(d.symbol), b = x?.bars.length ? barOf(x, d.t) : null; return x && b ? [{ ...d, price: cents(b.c * splitsSince(x.ev.split, d.t)) }] : [] }) }) }
  const save = () => { const q = (s: string) => (/[",]/.test(s) ? `"${s}"` : s); if (download('portfolio.csv', new Blob([['Date,Type,Symbol,Shares,Price', ...[...deals].sort((a, b) => a.t - b.t).map(d => [iso(d.t), d.qty < 0 ? 'Sell' : 'Buy', q(label(d.symbol)), Math.abs(d.qty), d.price].join())].join('\n')], { type: 'text/csv' }))) S.toast('Portfolio saved.') }
  const remove = (d: Deal) => { S.set({ deals: deals.filter(x => x !== d) }); setGone(d) }
  const trial = deals.length > 0 && deals.every(d => d.id.startsWith('ex-')), forms = <>{draft && <Entry key={draft.n} draft={draft} done={() => setDraft(null)} />}{paste && <Paste done={() => setPaste(false)} />}</>, open = (symbol: string, side: Draft['side']) => { setPaste(false); setDraft({ symbol, side, n: Date.now() }); document.querySelector('.view .scroll')?.scrollTo({ top: 0 }) }
  const bar = <div className="vbar"><button type="button" className="btn" onClick={() => open('', 'buy')}><Icon n="plus" size={15} />Add a purchase or sale</button><button type="button" className="btn ghost" onClick={() => { setDraft(null); setPaste(true) }}>Paste a list</button>{deals.length > 0 && !NOSAVE && <IconBtn n="download" label="Save as CSV" onClick={save} />}<span className="grow" />{DEMO ? <span className="note">Simulated companies and prices</span> : age && <span className="note">Prices from {age}</span>}</div>
  const p = k?.p, e = p ? Math.max(1, Math.floor(p.t.length / 700)) : 1, at = p ? p.t.map((_, i) => i).filter(i => (p.t.length - 1 - i) % e === 0 || i === 0) : []
  // The forms stay in one place, so that what they say is not lost when the first entry arrives.
  return <main className="view">{bar}<div className="scroll mkt">{forms}{gone && <Back key="back" d={gone} done={() => setGone(null)} />}
    {!deals.length ? <section className="lede"><h2>Your portfolio</h2><p>Enter what you bought and sold. You then see what it is worth, what it earned with dividends, how that compares with the same money in the {y.name}, and how much of the risk each stock brings.</p><p className="note">It stays in this browser. Nothing is sent anywhere, and a backup in Settings includes it.</p><p><button type="button" className="btn" disabled={busy} onClick={() => void fill()}>{busy ? 'Loading' : 'Try it with an example'}</button></p></section>
    : k && p ? <>
      {trial && <p className="note warn">These are example purchases at the closing prices of the time. <button type="button" className="btn small" onClick={() => { S.set({ deals: [] }); setGone(null) }}>Remove them</button></p>}
      {bad.size > 0 && <p className="note warn" role="alert">{[...bad.keys()].map(label).join(', ')} could not be loaded{[...bad.keys()].some(s => !have.has(s)) ? ' and is left out of all sums' : ''}. {[...bad.values()][0]} <button type="button" className="btn small" onClick={retry}>Try again</button></p>}
      {lost.length > 0 && <p className="note warn" role="alert">The dividends and splits of {lost.map(label).join(', ')} could not be loaded, so gains and comparisons are wrong for now. <button type="button" className="btn small" onClick={retry}>Try again</button></p>}
      {over.length > 0 && <p className="note warn" role="alert">More shares of {over.map(r => label(r.symbol)).join(', ')} were sold than bought. What is missing is not counted. Is there a purchase that is not entered yet?</p>}
      {k.odd.length > 0 && <p className="note" role="note">Please check {k.odd.slice(0, 4).map(d => `${label(d.symbol)} at ${px(d.price)} on ${date(d.t)}`).join(', ')}{k.odd.length > 4 ? ` and ${k.odd.length - 4} more` : ''}. The stock did not trade near that price on that day, so the day, the price or the number of shares may be wrong.</p>}
      <div className="split"><section className="lede"><h2>Your portfolio</h2>{words(k, sectors, y.name).map((w, i) => <p key={i}>{w}</p>)}</section>
        <section className="card"><Plot title={view === 'value' ? 'Value' : 'What 100 became'} x={i => date(p.t[at[i]])} tick={times(at.map(i => p.t[i]))} H={230} zero={view === 'value'}
          lines={view === 'value' ? [{ name: 'Put in', v: at.map(i => p.put[i]), color: 'var(--c2)' }, { name: 'Value', v: at.map(i => p.value[i]), color: 'var(--c1)' }] : [...(p.market ? [{ name: y.name, v: at.map(i => p.market![i] * 100), color: 'var(--c2)' }] : []), { name: 'Yours', v: at.map(i => p.index[i] * 100), color: 'var(--c1)' }]}
          y={v => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toPrecision(4)}M` : Math.abs(v) >= 1e4 ? `${+(v / 1e3).toPrecision(4)}k` : sum(v)).replace('-', '−')}><Seg label="Show" value={view} onChange={setView} options={[{ v: 'value', label: 'Money' }, { v: 'index', label: 'Return' }]} /></Plot>
          <p className="note">{view === 'value' ? `Put in is what you paid, minus what you got for sales. Dividends${p.paid - k.div >= 0.5 ? ' and parts of companies that were handed out' : ''} are not in the value.` : 'With dividends, and as if no money had been added or taken out on the way. That makes it fair to compare.'}</p></section></div>
      <div className="tiles figs">
        <div className="tile"><small>Value</small><b>{sum(k.total)}</b></div><div className="tile" title="With dividends, and only for the time you had the shares"><small>Latest day</small><b className={tone(day)}>{plus(day)}</b></div>
        <div className="tile" title="Value, sales, dividends and parts of companies received, minus all purchases"><small>Gain in all</small><b className={tone(k.gain)}>{plus(k.gain)}</b></div>
        {p.rate !== null && <div className="tile" title="The yearly rate at which everything you paid in grew, for the time it was in"><small>A year, on the money</small><b className={tone(p.rate)}>{pct(p.rate, 1)}</b></div>}
        <div className="tile"><small>Dividends received</small><b>{sum(k.div)}</b></div>{p.paid - k.div >= 0.5 && <div className="tile" title="What the parts of companies that were handed out to you were worth on that day"><small>Parts received</small><b>{sum(p.paid - k.div)}</b></div>}<div className="tile" title="The usual dividends of the last year, for the shares you have now"><small>Dividends a year now</small><b>{sum(k.income)}</b></div>
        {k.m && <div className="tile"><small>Size of its moves over a year</small><b>{k.m.vol.toFixed(0)}%</b></div>}{k.m?.beta != null && <div className="tile"><small>Moves for 1% of the market</small><b>{k.m.beta.toFixed(2).replace('-', '−')}%</b></div>}
      </div>
      <section className="card"><h3>Stocks</h3><div className="wide"><table className="tb hold"><thead><tr><th>Stock</th><th className="r">Shares</th><th className="r" title="Average price of the shares you still have, in today's shares, without parts of the company that were handed out">Paid</th><th className="r">Price</th><th className="r">Latest day</th><th className="r">Value</th><th className="r">Part</th><th className="r" title="Part of all the ups and downs of the portfolio over the last year">Risk</th><th className="r">Gain</th><th className="r" /><th className="r">Dividends</th><th /></tr></thead>
        <tbody>{k.rows.map(r => <Row key={r.symbol} r={r} total={k.total} risk={k.m?.risk.get(r.symbol)} chg={quotes.get(r.symbol)?.chg} trade={open} />)}</tbody></table></div>
        <p className="note">Gain is for the shares you still have, without dividends. Risk is the part of all ups and downs of the last year that came from this stock. If it is higher than its part of the money, the stock moves more than the rest, or together with it.</p></section>
      <div className="cols">{k.years.length > 1 && <section className="card"><h3>Dividends</h3><Columns title="Received in each year" rows={k.years.map(([t, v], i) => ({ k: String(t), v, strong: i < k.years.length - 1, tip: `${t}: ${sum(v)}${i === k.years.length - 1 ? ' so far' : ''}` }))} y={v => sum(v)} /><p className="note">Before taxes, for the shares you had on each day. It grows when companies pay more and when you buy more.</p></section>}<section className="card"><h3>Where the money is</h3><ul className="parts">{sectors.map(([s, v]) => <li key={s}><span>{s}</span><i><u style={{ width: `${(v / k.total) * 100}%` }} /></i><b>{((v / k.total) * 100).toFixed(0)}%</b></li>)}</ul></section>
        <section className="card"><h3>Purchases and sales</h3><div className="wide"><table className="tb"><thead><tr><th>Day</th><th /><th>Stock</th><th className="r">Shares</th><th className="r">Price</th><th className="r">Sum</th><th /></tr></thead><tbody>{[...deals].sort((a, b) => b.t - a.t).map(d => <tr key={d.id}><td>{date(d.t)}</td><td>{d.qty < 0 ? 'Sold' : 'Bought'}</td><td>{label(d.symbol)}</td><td className="r">{count(Math.abs(d.qty))}</td><td className="r">{px(d.price)}</td><td className="r">{money(Math.abs(d.qty) * d.price)}</td><td className="r"><IconBtn n="trash" size={15} label={`Remove ${label(d.symbol)}, ${date(d.t)}`} onClick={() => remove(d)} /></td></tr>)}</tbody></table></div></section></div>
      <p className="note end">{k.rows.some(r => r.parts.length) && `${k.rows.filter(r => r.parts.length).map(r => `${label(r.symbol)} (${r.parts.map(t => date(t, false)).join(', ')})`).join(', ')} handed out a part of the company or something similar. Its value on that day counts as received, and the same part of the purchase price has gone with it. If you kept the new shares, enter them as a purchase on that day, at the price of that day. `}Before taxes and fees. All amounts are added up as they are, so this only works for stocks in the same currency. It is not financial advice.</p>
    </>
    : ready ? <Empty title="No prices">{[...bad.values()][0]} <button type="button" className="btn small" onClick={retry}>Try again</button></Empty>
    : <div className="state"><span className="spin" />Loading all daily prices of your stocks</div>}
  </div></main>
}
function Back({ d, done }: { d: Deal; done: () => void }) {
  return <p className="note" role="status">{d.qty < 0 ? 'Sale' : 'Purchase'} of {count(Math.abs(d.qty))} {label(d.symbol)} removed. <button type="button" className="btn small" onClick={() => { const S = useStore.getState(); S.set({ deals: [...S.deals, d] }); done() }}>Put it back</button></p>
}
type Own = Holding & { price: number; value: number }
function Row({ r, total, risk, chg, trade }: { r: Own; total: number; risk?: number; chg?: number; trade: (s: string, side: 'buy' | 'sell') => void }) {
  const S = useStore.getState(), g = r.value - r.cost
  return <tr><td><button type="button" className="lnk" title="Open the report" onClick={() => { S.setSymbol(r.symbol); S.set({ view: 'report' }) }}><b>{label(r.symbol)}</b><small>{nameOf(r.symbol)}</small></button></td>
    {r.qty ? <><td className="r">{count(r.qty)}</td><td className="r">{px(r.cost / r.qty)}</td><td className="r">{px(r.price)}</td><td className={cx('r', chg !== undefined && tone(chg))}>{chg === undefined ? '' : pct(chg)}</td><td className="r">{sum(r.value)}</td><td className="r">{((r.value / total) * 100).toFixed(0)}%</td><td className="r">{risk === undefined ? '' : `${(Math.round(risk) || 0).toFixed(0).replace('-', '−')}%`}</td><td className={cx('r', tone(g))}>{plus(g)}</td><td className={cx('r', tone(g))}>{r.cost > 0 ? pct((g / r.cost) * 100, 1) : ''}</td></>
      : <><td className="mut" colSpan={7}>All sold</td><td className={cx('r', tone(r.real))} title="Gain of what was sold or handed out">{plus(r.real)}</td><td /></>}
    <td className="r">{r.div ? sum(r.div) : ''}</td><td className="r nowrap"><IconBtn n="plus" size={15} label={`Add a purchase of ${label(r.symbol)}`} onClick={() => trade(r.symbol, 'buy')} />{r.qty > 0 && <button type="button" className="btn small ghost" onClick={() => trade(r.symbol, 'sell')}>Sold</button>}</td></tr>
}
/** What the numbers say, in sentences. */
function words(k: { rows: Own[]; p: ReturnType<typeof past>; total: number; gain: number; income: number; m: ReturnType<typeof mix> }, sectors: [string, number][], other: string): string[] {
  const p = k.p!, out: string[] = [], held = k.rows.filter(r => r.qty > 0), top = held[0], part = top ? (top.value / k.total) * 100 : 0, risk = top && k.m?.risk.get(top.symbol), lead = k.m && [...k.m.risk].sort((a, b) => b[1] - a[1])[0]
  if (!p.bought) return ['There is no purchase for what was sold, so there is nothing to work out yet.']
  out.push(`${held.length ? `Your shares are worth ${sum(k.total)}.` : 'You have sold everything.'} You bought for ${sum(p.bought)}${p.sold ? ` and sold for ${sum(p.sold)}` : ''}${p.paid >= 0.5 ? `, and received ${[[k.rows.reduce((s, r) => s + r.div, 0), 'in dividends'], [k.rows.reduce((s, r) => s + r.got, 0), 'in parts of companies']].filter(x => +x[0] >= 0.5).map(x => `${sum(+x[0])} ${x[1]}`).join(' and ')}` : ''}. In all, that is a ${k.gain < 0 ? 'loss' : 'gain'} of ${sum(Math.abs(k.gain))}${p.rate !== null ? `, or ${pct(p.rate, 1)} a year on the money` : ''}.`)
  if (p.instead !== null) out.push(`The same money in the ${other} at the same times would have ${p.instead < 0 ? 'lost' : 'gained'} ${sum(Math.abs(p.instead))}. ${Math.abs(k.gain - p.instead) < p.bought * 0.005 ? 'That is about the same.' : `Your choice did ${k.gain > p.instead ? 'better' : 'worse'} by ${sum(Math.abs(k.gain - p.instead))}.`}`)
  if (held.length > 1 && top) out.push(`${label(top.symbol)} is ${part.toFixed(0)}% of the money${risk ? ` and brings ${risk.toFixed(0)}% of the risk` : ''}.${lead && lead[0] !== top.symbol && lead[1] > 30 ? ` ${lead[1] > 50 ? 'Most' : 'The largest part'} of the risk comes from ${label(lead[0])}, with ${lead[1].toFixed(0)}%.` : ''}${sectors.length > 1 && sectors[0][0] !== 'Other' && sectors[0][1] / k.total > 0.5 ? ` ${sectors[0][0]} makes up ${((sectors[0][1] / k.total) * 100).toFixed(0)}% of it all.` : ''}`)
  if (k.m) out.push(`With today’s mix, the worst day of the last year would have been ${pct(k.m.worst.v, 1)}, and the deepest fall ${pct(k.m.fall, 0)}.${k.m.calm > 5 ? ` Because the stocks do not all move together, the whole moves ${k.m.calm.toFixed(0)}% less than its parts.` : ''}`)
  if (k.income >= 0.5 && k.total > 0) out.push(`At the rate of the last year, they pay about ${sum(k.income)} in dividends a year, ${((k.income / k.total) * 100).toFixed(1)}% of the value.`)
  return out
}
