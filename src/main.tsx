import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import { startEngine } from './state/engine'
import { decodeLayout } from './state/share'
import { useStore } from './state/store'
import { App } from './ui/App'
import { Crash } from './ui/Crash'
import './ui/styles.css'

/** Was this window opened by the app itself? A link that only claims so is treated like any other shared layout. */
const mine = () => { try { return !!window.opener && window.opener.location.origin === location.origin } catch { return false } }

// A shared link carries its layout in the address. It opens beside the person's own, unsaved, and stays in the address so that a reload shows it again.
const m = /^#([sw])=(.+)$/.exec(location.hash)
if (m) {
  const l = decodeLayout(m[2]), s = useStore.getState(), popped = m[1] === 'w' && mine()
  if (l) useStore.setState({ layouts: [...s.layouts, l], cur: l.id, active: 0, view: 'charts', guest: true, popped, ...(popped ? { panel: null, dock: null } : {}) })
  else { s.toast('This link is damaged, so the layout could not be opened.', 'error'); history.replaceState(null, '', location.pathname + location.search) }
}
// Following a shared link in a tab that already shows the app changes only the part after the #.
addEventListener('hashchange', () => { if (/^#[sw]=/.test(location.hash)) location.reload() })

// If the last start never finished, a script may have been the reason, so this one leaves them out.
const FLAG = 'ta-vision:starting', flag = (v: string | null) => { try { if (v === null) localStorage.removeItem(FLAG); else localStorage.setItem(FLAG, v) } catch { /* no storage */ } }
let stuck = 0
try { stuck = +(localStorage.getItem(FLAG) ?? 0) } catch { /* no storage */ }
const safe = stuck > 0 && Date.now() - stuck > 3000
flag(String(Date.now()))
addEventListener('pagehide', () => flag(null))
startEngine(!safe)
if (safe && useStore.getState().scripts.length) useStore.getState().toast('The last start did not finish, so your scripts are off for now. Editing a script turns them on again.', 'error')
createRoot(document.getElementById('root')!).render(<Crash><App /></Crash>)
setTimeout(() => flag(null), 2000)
// Canvas text needs the web font, which may finish loading after the first paint.
void document.fonts?.ready.then(() => dispatchEvent(new Event('resize')))
