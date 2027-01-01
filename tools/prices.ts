/** Run it with: npm run prices. Options: --out folder, --largest number. */
import { appendFileSync, readFileSync } from 'node:fs'
import { collect } from './collect'

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const list = JSON.parse(readFileSync('tools/symbols.json', 'utf8')) as { largest: number; also: string[] }, t0 = Date.now()
const r = await collect({ out: arg('out') ?? 'prices', largest: Number(arg('largest') ?? list.largest), also: list.also, log: console.log })
console.log(`${r.updated} updated, ${r.symbols} available, ${r.failed.length} failed, ${Math.round((Date.now() - t0) / 1000)} seconds`)
if (r.failed.length) console.log(`::warning::No prices for ${r.failed.length} symbols: ${r.failed.slice(0, 20).join(' ')}`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`)
