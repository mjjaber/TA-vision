import { useMemo } from 'react'
import { describe, OPS, type Cond, type Operand } from '../engine/conditions'
import { defaults, INDICATORS, indicatorById, SOURCES } from '../engine/indicators'
import { Icon } from './icons'
import { IconBtn, Num, ParamFields, Pop } from './kit'
import { useStore } from '../state/store'

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const usable = () => [...indicatorById.values()].filter(d => d.plots.some(p => p.type !== 'none'))
export const defCond = (v = 0): Cond => ({ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'xup', b: { k: 'num', v } })

function OperandPick({ o, onChange, price }: { o: Operand; onChange: (o: Operand) => void; price: number }) {
  const scripts = useStore(s => s.scripts)
  const list = useMemo(usable, [scripts])
  const val = o.k === 'ind' ? `i:${o.id}:${o.plot}` : o.k === 'price' ? `p:${o.f}` : o.k
  const pick = (v: string) => {
    if (v === 'num') onChange({ k: 'num', v: price })
    else if (v.startsWith('p:')) onChange({ k: 'price', f: v.slice(2) })
    else if (v.startsWith('i:')) { const cut = v.lastIndexOf(':'), id = v.slice(2, cut), d = indicatorById.get(id)!; onChange({ k: 'ind', id, p: o.k === 'ind' && o.id === id ? o.p : defaults(d), plot: v.slice(cut + 1) }) }
  }
  const d = o.k === 'ind' ? indicatorById.get(o.id) : null
  return <span className="opd">
    <select className="in" aria-label="Value" value={val} onChange={e => pick(e.target.value)}>
      <option value="num">Number</option>
      {o.k === 'line' && <option value="line">Drawn trendline</option>}
      <optgroup label="Price">{SOURCES.map(s => <option key={s} value={`p:${s}`}>{cap(s)}</option>)}</optgroup>
      <optgroup label="Indicators">{list.flatMap(q => q.plots.filter(p => p.type !== 'none').map(p => <option key={q.id + p.k} value={`i:${q.id}:${p.k}`}>{q.short}{q.plots.length > 1 ? `: ${p.label}` : ''}</option>))}</optgroup>
    </select>
    {o.k === 'num' && <Num label="Number" value={o.v} onChange={v => onChange({ k: 'num', v })} />}
    {o.k === 'ind' && d && d.params.length > 0 && <Pop label={`${d.short} inputs`} className="ib" trigger={<Icon n="gear" size={15} />} cls="pad"><ParamFields defs={d.params} value={{ ...defaults(d), ...o.p }} onChange={p => onChange({ ...o, p })} /></Pop>}
  </span>
}
/** One condition: a comparison, or an event that an indicator reports. */
function CondRow({ c, onChange, onRemove, price }: { c: Cond; onChange: (c: Cond) => void; onRemove?: () => void; price: number }) {
  const scripts = useStore(s => s.scripts)
  const sig = useMemo(() => [...indicatorById.values()].filter(d => d.signals?.length), [scripts])
  // Which signal it is has its own field here, so only what changes the signal itself is left for the gear.
  const d = c.k === 'signal' ? indicatorById.get(c.id) : undefined, own = d?.params.filter(p => !p.options?.some(o => d.signals?.some(s => s.k === o.v))) ?? []
  const unary = c.k === 'cmp' && OPS.find(o => o.v === c.op)?.unary
  return <div className="cond">
    <select className="in kind" aria-label="Kind of condition" value={c.k} onChange={e => onChange(e.target.value === 'cmp' ? defCond(price) : { k: 'signal', id: sig[0].id, p: {}, sig: sig[0].signals![0].k })}><option value="cmp">Compare</option><option value="signal">Signal</option></select>
    {c.k === 'cmp' ? <>
      <OperandPick o={c.a} price={price} onChange={a => onChange({ ...c, a })} />
      <select className="in" aria-label="Comparison" value={c.op} onChange={e => { const op = e.target.value as typeof c.op, u = OPS.find(o => o.v === op)?.unary; onChange({ ...c, op, b: u && c.b.k !== 'num' ? { k: 'num', v: 3 } : u && !unary ? { k: 'num', v: 3 } : !u && unary ? { k: 'num', v: price } : c.b }) }}>{OPS.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
      {unary ? <Num label="Number of bars" value={c.b.k === 'num' ? c.b.v : 3} min={1} max={50} step={1} onChange={v => onChange({ ...c, b: { k: 'num', v: Math.round(v) } })} /> : <OperandPick o={c.b} price={price} onChange={b => onChange({ ...c, b })} />}
    </> : <>
      <select className="in" aria-label="Signal" value={`${c.id}|${c.sig}`} onChange={e => { const [id, s] = e.target.value.split('|'); onChange({ k: 'signal', id, p: id === c.id ? c.p : {}, sig: s }) }}>{sig.map(d => <optgroup key={d.id} label={d.name}>{d.signals!.map(s => <option key={s.k} value={`${d.id}|${s.k}`}>{d.short}: {s.label}</option>)}</optgroup>)}</select>
      {d && own.length > 0 && <Pop label="Signal inputs" className="ib" trigger={<Icon n="gear" size={15} />} cls="pad"><ParamFields defs={own} value={{ ...defaults(d), ...c.p }} onChange={p => onChange({ ...c, p })} /></Pop>}
    </>}
    <select className="in" aria-label="When" title="Whether it has to be so on the last bar, on any of the last bars, or on all of them" value={c.past ? `${c.all ? 'a' : 'i'}${c.past}` : 'i1'} onChange={e => { const { past: _, all: __, ...q } = c, v = +e.target.value.slice(1); onChange(v > 1 ? { ...q, past: v, ...(e.target.value[0] === 'a' ? { all: true as const } : {}) } : q) }}><option value="i1">now</option>{(['i', 'a'] as const).map(w => <optgroup key={w} label={w === 'i' ? 'At least once' : 'All the time'}>{[...new Set([2, 3, 5, 10, 21, 63, 250, ...(c.past && !!c.all === (w === 'a') ? [c.past] : [])])].sort((a, b) => a - b).map(n => <option key={n} value={w + n}>{w === 'i' ? `in the last ${n} bars` : `on each of the last ${n} bars`}</option>)}</optgroup>)}</select>
    {onRemove && <IconBtn n="x" size={15} label={`Remove: ${describe(c)}`} onClick={onRemove} />}
  </div>
}
export function CondList({ value, onChange, price, min = 0, add = 'Add condition' }: { value: Cond[]; onChange: (c: Cond[]) => void; price: number; min?: number; add?: string }) {
  return <div className="conds">
    {value.map((c, k) => <div key={k}>{k > 0 && <div className="and">and</div>}<CondRow c={c} price={price} onChange={q => onChange(value.map((x, j) => (j === k ? q : x)))} onRemove={value.length > min ? () => onChange(value.filter((_, j) => j !== k)) : undefined} /></div>)}
    <button type="button" className="btn small" onClick={() => onChange([...value, defCond(price)])}><Icon n="plus" size={14} />{add}</button>
  </div>
}
export { INDICATORS }
