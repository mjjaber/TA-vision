/** Run it with: npm run prices. Options: --out folder, --largest number. */
import { appendFileSync, readFileSync } from 'node:fs'
import { collect } from './collect'
import { study } from './study'

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const list = JSON.parse(readFileSync('tools/symbols.json', 'utf8')) as { largest: number; also: string[] }, t0 = Date.now()
const out = arg('out') ?? 'prices', r = await collect({ out, largest: Number(arg('largest') ?? list.largest), also: list.also, log: console.log })
console.log(`${r.updated} updated, ${r.symbols} available, ${r.failed.length} failed, ${Math.round((Date.now() - t0) / 1000)} seconds`)
if (r.failed.length) console.log(`::warning::No prices for ${r.failed.length} symbols: ${r.failed.slice(0, 20).join(' ')}`)
// Needed again even without new prices, because the program that makes it may have changed.
if (r.symbols) { const t1 = Date.now(), x = study(out); console.log(`market study: ${x.trial.stocks} stocks, ${x.marks.length} symbols, ${Math.round((Date.now() - t1) / 1000)} seconds`) }
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`)
