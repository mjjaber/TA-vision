import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import { startEngine } from './state/engine'
import { decodeLayout } from './state/share'
import { useStore } from './state/store'
import { App } from './ui/App'
import './ui/styles.css'

// A shared link carries its layout in the address. It opens beside the person's own, unsaved.
const m = /^#([sw])=(.+)$/.exec(location.hash)
if (m) {
  const l = decodeLayout(m[2])
  const s = useStore.getState()
  if (l) useStore.setState({ layouts: [...s.layouts, l], cur: l.id, active: 0, view: 'charts', guest: true, ...(m[1] === 'w' ? { panel: null, dock: null } : {}) })
  else s.toast('This link is damaged, so the layout could not be opened.', 'error')
  history.replaceState(null, '', location.pathname + location.search)
}
startEngine()
createRoot(document.getElementById('root')!).render(<App />)
// Canvas text needs the web font, which may finish loading after the first paint.
void document.fonts?.ready.then(() => dispatchEvent(new Event('resize')))
