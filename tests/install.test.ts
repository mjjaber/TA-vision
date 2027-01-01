import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('installing the site as an app', () => {
  const m = JSON.parse(readFileSync('public/app.webmanifest', 'utf8')) as { start_url: string; scope: string; icons: { src: string; sizes: string; purpose?: string }[] }
  it('has icons of the sizes it names, one of them for round shapes', () => {
    for (const i of m.icons) { const b = readFileSync(`public/${i.src}`); expect(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`).toBe(i.sizes) }
    expect(m.icons.some(i => i.purpose === 'maskable')).toBe(true); expect(existsSync('public/icon-180.png')).toBe(true)
  })
  // The site lies in a folder on GitHub Pages, and somewhere else on an own server.
  it('works in any folder, and keeps no old pages or prices', () => { expect([m.start_url, m.scope]).toEqual(['./', './']); expect(readFileSync('public/sw.js', 'utf8')).not.toMatch(/'fetch'|caches/) })
})
