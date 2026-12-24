import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { summarize, byCondition } from '../worker/src/index.js'
import * as C from '../js/core.js'
const SITE = 'https://logankramer032007-blip.github.io'
const API = { data: { name: 'Charizard', ebay: { dateRangeEnd: '2026-12-20', salesByGrade: { psa10: { count: 30, medianPrice: 900, minPrice: 700, maxPrice: 1200, smartMarketPrice: { price: 950.123, daysUsed: 30 } }, psa9: { count: 6, medianPrice: 300, smartMarketPrice: { price: 9999, daysUsed: 7 }, smartPriceOutlier: true }, cgc9_5: { count: 2, medianPrice: 200, smartMarketPrice: null }, psa8: { count: 0, medianPrice: 50 }, psa7: { count: 3, medianPrice: 'x' }, ungraded: { count: 5, medianPrice: 10 } } } } }
function setup({ key = 'k', reply = () => Response.json(API) } = {}) {
  const kv = new Map(), calls = [], jobs = []; globalThis.fetch = async (u, o) => { calls.push([String(u), o]); return reply() }
  const env = { PPT_API_KEY: key, ALLOWED_ORIGIN: SITE, CACHE: { get: async (k, t) => { const v = kv.get(k); return v === undefined ? null : t === 'json' ? JSON.parse(v) : v }, put: async (k, v) => { kv.set(k, v) } } }
  const go = async (path, headers = { Origin: SITE, 'CF-Connecting-IP': '1.1.1.1' }, method = 'GET') => { const r = await worker.fetch(new Request('https://w.test' + path, { headers, method }), env, { waitUntil: p => jobs.push(p) }); await Promise.all(jobs); return { status: r.status, cors: r.headers.get('Access-Control-Allow-Origin'), body: await r.json() } }
  return { kv, calls, go }
}
test('summary keeps only trustworthy averages', () => {
  const g = summarize(API).grades; assert.deepEqual(Object.keys(g).sort(), ['CGC 9.5', 'PSA 10', 'PSA 9']); assert.equal(g['PSA 10'].price, 950.12); assert.equal(g['PSA 9'].price, 300, 'flagged outlier uses the median'); assert.equal(g['PSA 9'].days, null); assert.deepEqual(summarize({}).grades, {}); assert.deepEqual(summarize(null).grades, {})
})
test('one credit-costing lookup, then the saved copy', async () => { const s = setup(); assert.equal((await s.go('/graded?id=42382')).body.grades['PSA 10'].price, 950.12); await s.go('/graded?id=42382'); assert.equal(s.calls.length, 1); assert.match(s.calls[0][0], /tcgPlayerId=42382&includeEbay=true&limit=1$/) })
test('the key never reaches the visitor', async () => { const s = setup({ key: 'SECRET' }); for (const p of ['/graded?id=1', '/health']) assert.ok(!JSON.stringify(await s.go(p)).includes('SECRET')); assert.equal(s.calls[0][1].headers.Authorization, 'Bearer SECRET') })
test('other sites, bad ids and other methods are refused', async () => { const s = setup(); assert.equal((await s.go('/graded?id=1', { Origin: 'https://evil.test' })).status, 403); assert.equal((await s.go('/graded?id=1', {})).status, 403); for (const id of ['', '0', '-1', '1&x=2', 'abc', '99999999999']) assert.equal((await s.go('/graded?id=' + encodeURIComponent(id))).status, 400); assert.equal((await s.go('/graded?id=1', undefined, 'POST')).status, 405); assert.equal(s.calls.length, 0) })
test('used-up credits pause lookups and serve the old copy', async () => {
  const s = setup({ reply: () => new Response('{}', { status: 429, headers: { 'Retry-After': '5000' } }) }); assert.equal((await s.go('/graded?id=5')).body.error, 'limit'); await s.go('/graded?id=6'); assert.equal(s.calls.length, 1, 'no more calls while paused')
  s.kv.set('c:7', JSON.stringify({ id: 7, at: Date.now() - 20 * 864e5, grades: { 'PSA 10': { price: 5, count: 1 } } })); const r = await s.go('/graded?id=7'); assert.equal(r.status, 200); assert.equal(r.body.stale, true)
})
test('missing key, refused key, outage and garbage are reported', async () => {
  assert.equal((await setup({ key: '' }).go('/graded?id=1')).body.error, 'setup'); assert.equal((await setup({ reply: () => new Response('', { status: 401 }) }).go('/graded?id=1')).body.error, 'key')
  for (const reply of [() => { throw Error('down') }, () => new Response('', { status: 500 }), () => new Response('<html>')]) assert.equal((await setup({ reply }).go('/graded?id=1')).body.error, 'provider')
  assert.deepEqual((await setup({ reply: () => new Response('', { status: 404 }) }).go('/graded?id=1')).body.grades, {})
})
test('one visitor cannot use every credit', async () => { const s = setup(); for (let i = 1; i <= 41; i++) await s.go('/graded?id=' + i); assert.equal(s.calls.length, 40) })
const now = Date.now(), card = { name: 'T', variants: [{ label: 'Holo', tcg: 1, cm: 0 }, { label: 'Reverse holo', tcg: 2, cm: 0 }, { label: 'Normal', tcg: 2, cm: 0 }] }, feed = (o = {}) => ({ graded: { 1: { at: now, grades: { 'PSA 10': { price: 950, count: 30, days: 30, low: 700, high: 1200, ...o } } }, 2: { at: now, grades: { 'PSA 10': { price: 80, count: 30, days: 30 } } } } })
const sale = (price, i) => ({ price, date: new Date(now - i * 864e5).toISOString().slice(0, 10), url: 'https://www.ebay.com/itm/12345678901' + i })
test('graded averages fill the grade tab with honest confidence', () => {
  const it = C.cleanItem({ id: 'a-1' }), v = C.valuation(it, 'PSA 10', card, feed(), now); assert.equal(v.value, 950); assert.equal(v.level, 3); assert.equal(C.valuation(it, 'PSA 9', card, feed(), now).value, null)
  assert.equal(C.valuation(it, 'PSA 10', card, feed({ count: 2 }), now).level, 1); assert.equal(C.valuation(it, 'PSA 10', card, feed({ days: null }), now).level, 1)
  assert.equal(C.valuation({ ...it, v: 1 }, 'PSA 10', card, feed(), now).level, 1, 'finishes that share a listing are low confidence'); assert.equal(C.valuation(it, 'PSA 10', card, {}, now).value, null)
})
test('three recorded sales replace the average, one does not', () => { const mk = n => C.cleanItem({ id: 'a-1', sales: { 'PSA 10': [1000, 1010, 1020].slice(0, n).map(sale) } }); assert.equal(C.valuation(mk(1), 'PSA 10', card, feed(), now).value, 950); assert.equal(C.valuation(mk(3), 'PSA 10', card, feed(), now).value, 1010) })
test('grades that are out of order are marked low confidence', () => {
  const g = (price) => ({ price, count: 99, days: 7 }), p = { graded: { 1: { at: now, grades: { 'PSA 7': g(1850), 'PSA 8': g(1395), 'PSA 9': g(1498), 'PSA 10': g(3330), 'CGC 9': g(4000) } } } }, it = C.cleanItem({ id: 'a-1' }), lv = k => C.valuation(it, k, card, p, now).level
  assert.deepEqual(['PSA 7', 'PSA 8', 'PSA 9', 'PSA 10'].map(lv), [1, 1, 1, 3])
})
const HIST = { data: { priceHistory: { variants: { 'Reverse Holofoil': { 'Near Mint': { history: [{ date: '2026-12-22', market: 9 }] }, 'Lightly Played': { history: [{ date: '2026-12-22', market: 7 }, { date: '2026-12-21', market: 5 }] }, 'Damaged': { history: [] } }, Normal: { 'Lightly Played': { history: [{ date: '2026-12-22', market: 1 }] } } } } } }
test('worn prices stay with their own printing', async () => {
  assert.deepEqual(byCondition(HIST).c, { 'Reverse Holofoil': { 'Lightly Played': 7 }, Normal: { 'Lightly Played': 1 } }); assert.deepEqual(byCondition({}).c, {})
  const s = setup({ reply: () => Response.json(HIST) }); assert.equal((await s.go('/conditions?id=9')).body.c.Normal['Lightly Played'], 1); assert.match(s.calls[0][0], /includeHistory=true&days=3/); await s.go('/graded?id=9'); assert.equal(s.calls.length, 2, 'the two answers are saved separately')
})
test('a worn card uses its own price, never a guessed discount', () => {
  const c = { name: 'T', variants: [{ label: 'Normal', tcg: 5, cm: 0 }, { label: 'Reverse holo', tcg: 5, cm: 0 }] }, pr = w => ({ tcg: { updated: new Date(now).toISOString(), p: { 5: { N: [200, 150, 250], R: [900, 800, 1000] } } }, conditions: { 5: { c: w } } }), it = (v, condition) => C.cleanItem({ id: 'a-1', v, condition }), val = (v, k, w) => C.valuation(it(v, k), 'Raw', c, pr(w), now)
  const w = { 'Reverse Holofoil': { 'Lightly Played': 7, Damaged: 50 } }; assert.equal(val(1, 'Lightly Played', w).value, 7); assert.equal(val(1, 'Near Mint', w).value, 9)
  assert.equal(val(0, 'Lightly Played', w).value, 2, 'other finishes keep the near mint price'); assert.equal(val(0, 'Lightly Played', w).level, 1); assert.equal(val(1, 'Damaged', w).value, 9, 'an impossible worn price is ignored')
})
