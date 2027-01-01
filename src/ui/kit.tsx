import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SOURCES } from '../engine/indicators'
import { isFrom } from '../engine/since'
import type { ParamDef, Params, ParamValue } from '../engine/types'
import { Icon } from './icons'
import { NOSAVE } from '../state/store'

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')

const SAVES = new Set(['download', 'camera'])
export function IconBtn({ n, label, on, onClick, size, className, disabled, kbd, badge }: { n: string; label: string; on?: boolean; onClick?: (e: React.MouseEvent) => void; size?: number; className?: string; disabled?: boolean; kbd?: string; badge?: number }) {
  if (NOSAVE && SAVES.has(n)) return null
  return <button type="button" className={cx('ib', on && 'on', className)} aria-label={label} aria-pressed={on} title={kbd ? `${label} (${kbd})` : label} onClick={onClick} disabled={disabled}><Icon n={n} size={size} />{!!badge && <span className="badge">{badge > 99 ? '99+' : badge}</span>}</button>
}

/* ------------------------------------------------------------ dialog */

export function Dialog({ title, onClose, children, width = 460, foot, className }: { title: ReactNode; onClose: () => void; children: ReactNode; width?: number; foot?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null), id = useId()
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null, el = ref.current!
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus()
    return () => was?.focus?.()
  }, [])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    if (e.key !== 'Tab') return
    const f = [...ref.current!.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex="0"]')].filter(x => !x.hasAttribute('disabled') && x.offsetParent)
    if (!f.length) return
    const a = f[0], z = f[f.length - 1]
    if (e.shiftKey && (document.activeElement === a || document.activeElement === ref.current)) { e.preventDefault(); z.focus() } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
  }
  return createPortal(
    <div className="scrim" onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={cx('dialog', className)} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} style={{ '--w': `${width}px` } as CSSProperties} onKeyDown={key}>
        <header><h2 id={id}>{title}</h2><IconBtn n="x" label="Close" onClick={onClose} /></header>
        <div className="body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>, document.body)
}

/* ------------------------------------------------------------ popover menu */

const Close = createContext<() => void>(() => {})
export const useClose = () => useContext(Close)

export function Pop({ trigger, children, align = 'left', label, className, cls, width, disabled }: { trigger: ReactNode; children: ReactNode; align?: 'left' | 'right'; label: string; className?: string; cls?: string; width?: number; disabled?: boolean }) {
  const [open, setOpen] = useState(false), b = useRef<HTMLButtonElement>(null), close = useCallback(() => { setOpen(false); b.current?.focus() }, [])
  return <>
    <button ref={b} type="button" disabled={disabled} className={cx(className ?? 'btn ghost', open && 'on')} aria-haspopup="true" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(o => !o)}>{trigger}</button>
    {open && <Float at={() => { const r = b.current!.getBoundingClientRect(); return { x: align === 'left' ? r.left : r.right, y: r.bottom + 4, top: r.top - 4 } }} align={align} onClose={close} skip={b.current} className={cls} width={width}>{children}</Float>}
  </>
}
/** The small windows that are open, the newest last. */
const floats: HTMLElement[] = []
export function Float({ at, align = 'left', onClose, children, skip, className, width }: { at: () => { x: number; y: number; top?: number }; align?: 'left' | 'right'; onClose: () => void; children: ReactNode; skip?: HTMLElement | null; className?: string; width?: number }) {
  const ref = useRef<HTMLDivElement>(null), [p, setP] = useState<CSSProperties>({ visibility: 'hidden' })
  useLayoutEffect(() => {
    const el = ref.current!, r = el.getBoundingClientRect(), a = at(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight
    const x = Math.max(6, Math.min(vw - r.width - 6, align === 'left' ? a.x : a.x - r.width))
    const below = vh - a.y - 8, above = (a.top ?? a.y) - 8, up = r.height > below && above > below
    setP({ left: x, top: up ? Math.max(6, (a.top ?? a.y) - Math.min(r.height, above)) : a.y, maxHeight: up ? above : below })
    el.querySelector<HTMLElement>('[data-autofocus],button,input')?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const el = ref.current!
    floats.push(el)
    // One that was opened from inside this one belongs to it.
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!floats.slice(floats.indexOf(el)).some(f => f.contains(t)) && !skip?.contains(t)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && floats.at(-1) === el) { e.stopPropagation(); e.stopImmediatePropagation(); onClose() } }
    addEventListener('pointerdown', down, true); addEventListener('keydown', esc, true)
    return () => { floats.splice(floats.indexOf(el), 1); removeEventListener('pointerdown', down, true); removeEventListener('keydown', esc, true) }
  }, [onClose, skip])
  const nav = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const f = [...ref.current!.querySelectorAll<HTMLElement>('button:not([disabled])')], k = f.indexOf(document.activeElement as HTMLElement)
    if (!f.length || (e.target as HTMLElement).tagName === 'INPUT' && k < 0 && e.key === 'ArrowUp') return
    e.preventDefault()
    f[(k + (e.key === 'ArrowDown' ? 1 : -1) + f.length) % f.length].focus()
  }
  return createPortal(<div ref={ref} className={cx('pop', className)} style={{ ...p, width }} onKeyDown={nav}><Close.Provider value={onClose}>{children}</Close.Provider></div>, document.body)
}
export function Item({ icon, children, onClick, on, kbd, danger, keep, disabled }: { icon?: string; children: ReactNode; onClick?: () => void; on?: boolean; kbd?: string; danger?: boolean; keep?: boolean; disabled?: boolean }) {
  const close = useClose()
  if (NOSAVE && icon && SAVES.has(icon)) return null
  return <button type="button" className={cx('item', on && 'on', danger && 'danger')} disabled={disabled} onClick={() => { if (!keep) close(); onClick?.() }}>{icon !== undefined && <span className="ii">{icon && <Icon n={icon} size={16} />}</span>}<span className="il">{children}</span>{on && <Icon n="check" size={14} />}{kbd && <kbd>{kbd}</kbd>}</button>
}
export const Group = ({ children }: { children: ReactNode }) => <div className="grp">{children}</div>

/* ------------------------------------------------------------ fields */

/** Number input that keeps what is being typed and commits only valid values. */
export function Num({ value, onChange, min, max, step, label, className, autoFocus, id, suffix }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number | 'any'; label?: string; className?: string; autoFocus?: boolean; id?: string; suffix?: string }) {
  const [s, setS] = useState(String(value)), typing = useRef(false)
  useEffect(() => { if (!typing.current) setS(String(value)) }, [value])
  const ok = (v: number) => Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max), bad = s.trim() === '' || !ok(+s)
  const el = <input id={id} type="number" inputMode="decimal" className={cx('in num', className)} aria-label={label} aria-invalid={bad} value={s} min={min} max={max} step={step ?? 'any'} data-autofocus={autoFocus || undefined}
    onFocus={() => { typing.current = true }} onBlur={() => { typing.current = false; setS(String(value)) }}
    onChange={e => { setS(e.target.value); const v = +e.target.value; if (e.target.value.trim() !== '' && ok(v)) onChange(v) }} />
  return suffix ? <span className="sfx">{el}<i>{suffix}</i></span> : el
}
export const Toggle = ({ on, onChange, children, hint }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode }) => <label className="tgl"><input type="checkbox" role="switch" checked={on} onChange={e => onChange(e.target.checked)} /><span className="sw" /><span>{children}{hint && <small>{hint}</small>}</span></label>
export const Field = ({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) => <label className="field"><span className="fl">{label}</span>{children}{hint && <small>{hint}</small>}</label>
export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { v: T; label: ReactNode }[]; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(o => <button type="button" key={o.v} aria-pressed={o.v === value} className={cx(o.v === value && 'on')} onClick={() => onChange(o.v)}>{o.label}</button>)}</div>
}
export const SWATCHES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263', '#8b8d93', '#e7e6e3', '#26a69a', '#ef5350']
export function Color({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return <Pop label={label} className="clr" trigger={<i style={{ backgroundColor: value }} />} cls="swp">
    <div className="sws">{SWATCHES.map(c => <Swatch key={c} c={c} on={c === value} set={onChange} />)}</div>
    <label className="custom">Custom <input type="color" value={value.slice(0, 7)} onChange={e => onChange(e.target.value)} /></label>
  </Pop>
}
function Swatch({ c, on, set }: { c: string; on: boolean; set: (c: string) => void }) { const close = useClose(); return <button type="button" className={cx('sw1', on && 'on')} style={{ backgroundColor: c }} aria-label={c} onClick={() => { set(c); close() }} /> }

export interface SourceOpt { v: string; label: string }
/** One day or two. While a year is being typed the field holds a day that does not exist yet, and it is kept here until it does. */
function Days({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(value.split('/'))
  useEffect(() => setV(value.split('/')), [value])
  const set = (n: number, x: string) => { const q = v.map((o, j) => (j === n ? x : o)); setV(q); if (isFrom(q.join('/'))) onChange(q.join('/')) }
  return <>{v.map((x, n) => <input key={n} className="in" type="date" aria-label={n ? 'To this day' : label} value={x} min="1950-01-01" max="2099-12-31" onChange={e => set(n, e.target.value)} onBlur={() => { if (!v.every(isFrom)) setV(value.split('/')) }} />)}{v.length > 1 && v.every(isFrom) && v[0] > v[1] && <small className="warn">The second day has to come after the first.</small>}</>
}
export function ParamFields({ defs, value, onChange, sources = [] }: { defs: ParamDef[]; value: Params; onChange: (p: Params) => void; sources?: SourceOpt[] }) {
  const set = (k: string, v: ParamValue) => onChange({ ...value, [k]: v })
  return <div className="params">{defs.map(d => {
    const v = value[d.k] ?? d.def
    if (d.type === 'bool') return <Toggle key={d.k} on={!!v} onChange={x => set(d.k, x)}>{d.label}</Toggle>
    return <Field key={d.k} label={d.label}>{
      d.type === 'int' || d.type === 'float' ? <Num label={d.label} value={Number(v)} min={d.min} max={d.max} step={d.type === 'int' ? 1 : d.step} onChange={x => set(d.k, d.type === 'int' ? Math.round(x) : x)} />
      : d.type === 'color' ? <Color label={d.label} value={String(v)} onChange={x => set(d.k, x)} />
      : d.type === 'date' ? <span className="days"><select className="in" aria-label={`${d.label}: kind`} value={v === 'year' ? 'year' : String(v).includes('/') ? 'span' : 'day'} onChange={e => { const a = v === 'year' ? `${new Date().getFullYear() - 1}-01-01` : String(v).split('/')[0]; set(d.k, { year: 'year', day: a, span: `${a}/${a.slice(0, 4)}-12-31` }[e.target.value]!) }}><option value="year">Each year’s beginning</option><option value="day">A day</option><option value="span">A time with an end</option></select>{v !== 'year' && <Days key={String(v).split('/').length} label={d.label} value={String(v)} onChange={x => set(d.k, x)} />}</span>
      : <select className="in" value={String(v)} onChange={e => set(d.k, e.target.value)}>{d.type === 'source' ? <>{SOURCES.map(o => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}{sources.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}</> : d.options?.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
    }</Field>
  })}</div>
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><b>{title}</b>{children && <p>{children}</p>}</div>

/* ------------------------------------------------------------ formatting */

export const px = (p: number, dp?: number) => { if (!Number.isFinite(p)) return 'n/a'; const a = Math.abs(p), d = dp ?? (a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : a === 0 ? 2 : Math.min(10, 2 - Math.floor(Math.log10(a)))); return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: dp ?? Math.max(d, a < 100 && a >= 1 ? 4 : d) }) }
export const pct = (x: number, d = 2) => (Number.isFinite(x) ? `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}%` : 'n/a')
export const money = (x: number) => (Number.isFinite(x) ? `${x < 0 ? '−' : ''}${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'n/a')
export const tone = (x: number) => (x > 0 ? 'up' : x < 0 ? 'dn' : '')
export const big = (v: number) => { const a = Math.abs(v); return !Number.isFinite(v) ? 'n/a' : a >= 1e12 ? `${(v / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : a >= 1 ? v.toFixed(1) : String(+v.toPrecision(3)) }
