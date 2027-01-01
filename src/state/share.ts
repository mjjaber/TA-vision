/** Links, files and pictures. */
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'
import { cleanLayout, DEMO, uid, useStore, type Layout } from './store'

const b64 = (u: Uint8Array) => { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

/** The layout travels inside the link itself, so nothing is uploaded anywhere. */
export const encodeLayout = (l: Layout) => b64(deflateSync(strToU8(JSON.stringify(l)), { level: 9 }))
export function decodeLayout(s: string): Layout | null {
  try { const l = cleanLayout(JSON.parse(strFromU8(inflateSync(un64(s), { out: new Uint8Array(4e6) })))); return l && { ...l, id: uid() } } catch { return null }
}
export const shareUrl = (l: Layout) => `${location.href.split('#')[0]}#s=${encodeLayout(l)}`

/** Save a file. Returns false where the page is embedded and the browser would silently drop the download. */
export function download(name: string, data: Blob | string, type = 'text/plain'): boolean {
  if (DEMO && window.self !== window.top) { useStore.getState().toast('This demo cannot save files. The full app can.'); return false }
  const u = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data), a = document.createElement('a')
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(u), 10000)
  return true
}
/** Quote a CSV field, and defuse values that a spreadsheet would run as a formula. */
export const csvCell = (v: unknown) => { let s = v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export const csv = (rows: unknown[][]) => rows.map(r => r.map(csvCell).join(',')).join('\n')
