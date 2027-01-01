import { Component, type ReactNode } from 'react'
import { download } from '../state/share'
import { layoutOf, NOSAVE, PERSIST, restore, save, useStore } from '../state/store'

/** Everything that is saved, without the private data key. */
export const backup = () => { const S = useStore.getState(); return download(`ta-vision-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(Object.fromEntries(PERSIST.map(k => [k, k === 'settings' ? { ...S.settings, tdKey: '' } : S[k]])), null, 1), 'application/json') }

/** Shown instead of a blank page if drawing the app fails, with ways back that lose as little as possible. */
export class Crash extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) { return { err } }
  render() {
    const { err } = this.state
    if (!err) return this.props.children
    const S = useStore.getState(), again = () => location.reload()
    const drop = () => {
      const rest = S.layouts.filter(l => l.id !== layoutOf(S).id)
      useStore.setState(rest.length ? { layouts: rest, cur: rest[0].id, active: 0 } : { layouts: restore(null).layouts, cur: '', active: 0 })
      save(); again()
    }
    return <main className="crash" role="alert">
      <h1>This page could not be drawn</h1>
      <p>Your saved layouts are still in this browser. Loading the page again often helps.</p>
      <p className="note">{err.message}</p>
      <div className="row wrap"><button type="button" className="btn primary" onClick={again}>Load again</button>
        {S.guest ? <button type="button" className="btn" onClick={() => { history.replaceState(null, '', location.pathname + location.search); again() }}>Open my own layouts</button> : <>
          <button type="button" className="btn" hidden={NOSAVE} onClick={backup}>Save backup</button>
          <button type="button" className="btn danger" onClick={drop}>Remove the open layout</button></>}</div>
    </main>
  }
}
