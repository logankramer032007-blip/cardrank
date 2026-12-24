// Graded averages, looked up one card at a time and only for cards the visitor opens or owns.
import * as Store from './store.js'
import { GRADED_URL } from './config.js?v=5'
const base = ['localhost', '127.0.0.1'].includes(location.hostname) ? new URLSearchParams(location.search).get('graded') || GRADED_URL : GRADED_URL
const WEEK = 7 * 864e5, inflight = new Map(); let known = {}, loaded, blockedUntil = 0
export const state = { on: !!base, problem: '' }
export const all = () => known
export const load = () => loaded ??= Store.get('graded').then(x => { known = x || {} }).catch(() => {})
const fresh = id => known[id] && Date.now() - known[id].at < WEEK
let saveT; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => Store.put('graded', known).catch(() => {}), 400) }
/** Resolves true when new prices arrived. Never throws: graded prices are an extra. */
export async function fetchCard(id) {
  if (!base || !id) return false; await load(); if (fresh(id) || Date.now() < blockedUntil) return false
  if (!inflight.has(id)) inflight.set(id, (async () => {
    try {
      const r = await fetch(`${base}/graded?id=${id}`, { signal: AbortSignal.timeout(16000) }), d = await r.json()
      if (!r.ok || !d.grades) { state.problem = d.error || 'provider'; blockedUntil = Date.now() + (d.error === 'limit' ? 30 : 5) * 60000; return false }
      state.problem = ''; known[id] = { at: d.stale ? Date.now() - WEEK + 36e5 : d.at, seen: d.at, until: d.until, grades: d.grades }; save(); return true
    } catch { state.problem = 'provider'; blockedUntil = Date.now() + 60000; return false } finally { inflight.delete(id) }
  })())
  return inflight.get(id)
}
// Prices for worn copies, looked up only when a card is marked as worn.
let worn = {}, wornP; export const conditions = () => worn
export const loadWorn = () => wornP ??= Store.get('worn').then(x => { worn = x || {} }).catch(() => {})
export async function fetchWorn(id) {
  if (!base || !id) return false; await loadWorn(); if ((worn[id] && Date.now() - worn[id].at < WEEK) || Date.now() < blockedUntil) return false
  try { const r = await fetch(`${base}/conditions?id=${id}`, { signal: AbortSignal.timeout(16000) }), d = await r.json(); if (!r.ok || !d.c) { if (d.error === 'limit') { state.problem = 'limit'; blockedUntil = Date.now() + 30 * 60000 } return false } worn[id] = { at: Date.now(), c: d.c }; Store.put('worn', worn).catch(() => {}); return true } catch { return false }
}
/** Fills in owned cards a few at a time, in the order given. */
export async function fill(ids, onNew, max = 20) { if (!base) return; await load(); let n = 0; for (const id of [...new Set(ids)]) { if (n >= max || Date.now() < blockedUntil) break; if (!id || fresh(id)) continue; n++; if (await fetchCard(id)) onNew() } }
export const message = () => ({ limit: 'Today\'s free lookups are used up. This card will fill in tomorrow.', setup: 'Graded prices are not set up yet.', key: 'The graded price key was refused.', provider: 'Graded prices did not load. Try again in a minute.' })[state.problem] || ''
