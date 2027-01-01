/**
 * Run it with: npm run prices. Options: --out folder, --largest number, --live address of the published site.
 * With an address it also decides whether the new prices should be published: not if nothing is newer than what visitors
 * already see, and not if a fault at Yahoo left only a part of the stocks.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Index } from '../src/data/files'
import { collect } from './collect'
import { publishing } from './publishing'
import { study } from './study'

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const list = JSON.parse(readFileSync('tools/symbols.json', 'utf8')) as { largest: number; also: string[] }, t0 = Date.now(), largest = Number(arg('largest') ?? list.largest), site = arg('live')
/** What visitors see now. Null if nothing has been published, undefined if the site did not answer. */
async function live(): Promise<Pick<Index, 'at' | 'rows'> | null | undefined> {
  if (!site) return undefined
  try {
    const r = await fetch(new URL(`data/index.json?${Date.now()}`, site), { signal: AbortSignal.timeout(20000) })
    return r.status === 404 ? null : r.ok ? ((await r.json()) as Index) : undefined
  } catch { return undefined }
}
const out = arg('out') ?? 'prices', r = await collect({ out, largest, also: list.also, log: console.log })
console.log(`${r.updated} updated, ${r.symbols} available, ${r.failed.length} failed, ${Math.round((Date.now() - t0) / 1000)} seconds`)
if (r.failed.length) console.log(`::warning::No new prices for ${r.failed.length} symbols: ${r.failed.slice(0, 20).join(' ')}`)
// Needed again even without new prices, because the program that makes it may have changed.
if (r.symbols) { const t1 = Date.now(), x = study(out); console.log(`market study: ${x.trial.stocks} stocks, ${x.marks.length} symbols, ${Math.round((Date.now() - t1) / 1000)} seconds`) }
const was = await live(), p = publishing({ symbols: r.symbols, at: r.symbols ? (JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) as Index).at : 0, changed: r.changed }, was, largest + list.also.length)
console.log(was ? `the site has ${was.rows.length} symbols from ${new Date(was.at).toISOString()}` : was === null ? 'the site has no prices yet' : 'the site was not asked or did not answer', p)
if (!p.enough) console.log(`::warning::Only ${r.symbols} symbols were collected. The site keeps the prices that it has.`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\nenough=${p.enough}\nnewer=${p.newer}\n`)
