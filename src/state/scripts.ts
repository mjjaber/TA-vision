/** Turns the person's scripts into ordinary indicators, so alerts, rules and other indicators can use them. */
import { simPrice } from '../data/sim'
import { indicatorById } from '../engine/indicators'
import { ScriptError } from '../engine/script/parser'
import { runScript, type ScriptResult } from '../engine/script/run'
import type { Bar, IndicatorDef } from '../engine/types'
import type { Script } from './store'

const made = new Map<string, string>()
const errors = new Map<string, { msg: string; line?: number }>()
/** Strategy results from the latest run of each script, for the tester. */
export const scriptError = (id: string) => errors.get(id)
export const errorOf = (e: unknown) => ({ msg: (e as Error)?.message ?? String(e), line: e instanceof ScriptError ? e.line : undefined })

let probe: Bar[] | null = null
/** Bars used only to discover a script's inputs and plots. Never shown. */
const probeBars = () => (probe ??= Array.from({ length: 320 }, (_, k) => {
  const t = Date.UTC(2024, 0, 1) + k * 36e5, s = { name: '', seed: 5, base: 100, vol: 0.03, drift: 0, volume: 1, dp: 2 }
  const o = simPrice(s, t), c = simPrice(s, t + 36e5)
  return { t, o, c, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, v: 1000 + (k % 17) * 40 }
}))

export function compile(s: Script): ScriptResult { return runScript(s.source, probeBars(), { ms: 36e5, budget: 3000 }) }

export function registerScripts(list: Script[]) {
  const seen = new Set<string>()
  for (const s of list) {
    const key = `script:${s.id}`
    seen.add(key)
    if (made.get(key) === s.source + s.name) continue
    made.set(key, s.source + s.name)
    try {
      const r = compile(s)
      errors.delete(s.id)
      const def: IndicatorDef = {
        id: key, name: r.title || s.name, short: r.title || s.name, group: 'Momentum', desc: 'Your script', overlay: r.overlay, params: r.params, plots: r.plots,
        signals: r.out.signals?.map(q => ({ k: q.k, label: q.label })),
        calc: (x, p) => runScript(s.source, x.bars, { params: p, ms: x.ms, up: x.up, down: x.down, budget: 4000 }).out,
      }
      indicatorById.set(key, def)
    } catch (e) { errors.set(s.id, errorOf(e)) /* Charts keep running the last version that worked. */ }
  }
  for (const k of made.keys()) if (!seen.has(k)) { made.delete(k); indicatorById.delete(k) }
}
