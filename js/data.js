// Catalog, prices, history and artwork index. All are static files published daily by GitHub Actions.
import { norm } from './core.js'
const local = ['localhost', '127.0.0.1'].includes(location.hostname) && !new URLSearchParams(location.search).has('live')
const BASE = local ? 'data/' : 'https://raw.githubusercontent.com/logankramer032007-blip/cardrank/market-data/'
const IMG = 'https://assets.tcgdex.net/en/'
let versions, versionsP
export const state = { prices: null, status: null, movers: null, offline: false }

async function request(name, ms = 60000) {
  for (let i = 0; ; i++) {
    try { const r = await fetch(BASE + name, { signal: AbortSignal.timeout(ms) }); if (r.ok) return r; if (r.status === 404 || i > 2) throw Object.assign(Error(`${name}: ${r.status}`), { fatal: true }) }
    catch (e) { if (e.fatal || i > 2 || !navigator.onLine) throw e }
    await new Promise(r => setTimeout(r, 700 * 2 ** i + Math.random() * 300))
  }
}
const store = () => 'caches' in window ? caches.open('cardrank-data').catch(() => null) : null
const loadVersions = () => versionsP ??= request('versions.json', 8000).then(r => r.json()).catch(e => { if (!e.fatal) state.offline = true; versionsP = null; return null })
const inflight = new Map()
/** Downloads a file only when its published version changed. Falls back to the saved copy when offline. */
export function load(name, type = 'json') {
  if (inflight.has(name)) return inflight.get(name)
  const p = (async () => {
    versions = await loadVersions(); const c = await store(), key = new Request('/cardrank-data/' + name), old = await c?.match(key), want = versions?.[name]
    if (old && (!versions || old.headers.get('x-version') === want)) return type === 'json' ? old.json() : old.arrayBuffer()
    try { const buf = await (await request(name)).arrayBuffer(); c?.put(key, new Response(buf, { headers: { 'x-version': want || '' } })).catch(() => {}); return type === 'json' ? JSON.parse(new TextDecoder().decode(buf)) : buf }
    catch (e) { if (old) { state.offline = true; return type === 'json' ? old.json() : old.arrayBuffer() } throw e }
  })()
  inflight.set(name, p); p.catch(() => inflight.delete(name)); return p
}

let cards = [], byId = new Map(), sets = [], ready
export const catalog = () => ready ??= load('catalog.json').then(c => {
  sets = c.sets.map(s => ({ id: s[0], name: s[1], serieId: s[2], serie: s[3], total: s[4], release: s[5], abbr: s[7] }))
  cards = c.cards.map(r => { const s = sets[r[0]]; return { id: s.id + '-' + r[1], localId: r[1], name: r[2], hp: r[3], rarity: c.rarities[r[4]], setId: s.id, serieId: s.serieId, set: s.name, abbr: s.abbr, total: s.total, release: s.release, number: /^\d+$/.test(r[1]) && s.total ? r[1].replace(/^0+(?=\d)/, '') + '/' + s.total : r[1], variants: r[5].map(v => ({ label: c.labels[v[0]], tcg: v[1], cm: v[2] })), key: norm(r[2]) } })
  byId = new Map(cards.map(x => [x.id, x])); return cards
}).catch(e => { ready = null; throw e })
export const card = id => byId.get(id)
export const allCards = () => cards
export const allSets = () => sets
export const image = (c, size = 'low') => c ? `${IMG}${c.serieId}/${c.setId}/${encodeURIComponent(c.localId)}/${size}.webp` : ''
export const prices = async () => state.prices ??= await load('prices.json')
export const status = async () => state.status ??= await load('status.json')
export const movers = async () => state.movers ??= await load('movers.json')
export const history = setId => load('history/' + setId + '.json')

/** Ranks by name, number and set, all words required. */
export function find(q, limit = 60) {
  const m = q.match(/#?\b([a-z]{0,5}\d{1,4}[a-z]?)\s*\/\s*([a-z]*\d+)\b/i); let rest = q; let no, total
  if (m) { no = m[1].toLowerCase().replace(/^0+(?=\d)/, ''); total = +m[2].replace(/\D/g, ''); rest = q.replace(m[0], ' ') }
  const words = norm(rest).split(' ').filter(Boolean); if (!words.length && !no) return []
  const out = []
  for (const c of cards) {
    const n = c.localId.toLowerCase().replace(/^0+(?=\d)/, ''); if (no && n !== no) continue
    let s = no ? (c.total === total ? 30 : 5) : 0, ok = true
    for (const w of words) { const names = c.key.split(' '); if (names.includes(w)) s += 12; else if (c.key.includes(w)) s += w.length > 2 ? 6 : 1; else if (n === w) s += 9; else if (c.abbr.toLowerCase() === w) s += 7; else if (norm(c.set).split(' ').some(x => x.startsWith(w))) s += 5; else { ok = false; break } }
    if (!ok) continue; if (c.key === words.join(' ')) s += 10; out.push([s, c])
  }
  return out.sort((a, b) => b[0] - a[0] || b[1].release.localeCompare(a[1].release)).slice(0, limit).map(x => x[1])
}
