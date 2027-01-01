/**
 * Should these prices go live? `live` is what the site shows now: null if it has none yet, undefined if that is not known.
 * `newer` also repairs a run whose prices were saved but never published.
 */
export function publishing(got: { symbols: number; at: number; changed: boolean }, live: { at: number; rows: unknown[] } | null | undefined, wanted: number): { enough: boolean; newer: boolean } {
  return { enough: live === null || got.symbols >= 0.9 * (live ? Math.min(live.rows.length, wanted) : wanted), newer: live ? got.at > live.at : got.changed }
}
