// Everything the user saves lives in this browser (IndexedDB). Nothing is uploaded.
import { cleanItem, migrateV1, localDay } from './core.js'
let db
const open = () => db ??= new Promise((ok, no) => { const r = indexedDB.open('cardrank', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const tx = async (mode, fn) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error) }) }
export const get = k => tx('readonly', s => s.get(k))
export const put = (k, v) => tx('readwrite', s => s.put(v, k))
export const del = k => tx('readwrite', s => s.delete(k))
export const keys = () => tx('readonly', s => s.getAllKeys())
const old = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }

/** Loads the collection. The first time, version 1 data is copied over; the original stays in localStorage untouched. */
export async function loadAll(findCard) {
  let items = await get('items'), hist = await get('valueHistory'), migrated = 0
  if (!items) { const v1 = old('cardrank-v1', []); items = migrateV1(v1, findCard); migrated = items.length; if (migrated) { await put('v1-backup', v1); await put('items', items) } }
  if (!hist) hist = old('cr-history', []).filter(x => x?.day && Number.isFinite(x.total)).map(x => ({ day: x.day, total: x.total, count: x.count || 0, src: 'v1' }))
  return { items: items.map(cleanItem).filter(Boolean), history: hist, settings: { theme: old('cr-light', false) ? 'light' : 'dark', ...(await get('settings') || {}) }, scans: await get('scans') || [], migrated }
}
export const snapshot = (hist, total, count) => { const day = localDay(); const h = hist.filter(x => x.day !== day); if (count) h.push({ day, total: Math.round(total * 100) / 100, count }); return h.slice(-1500) }
