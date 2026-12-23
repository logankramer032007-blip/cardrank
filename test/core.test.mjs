import test from 'node:test'
import assert from 'node:assert/strict'
import * as C from '../js/core.js'
import { thin, addSnapshot, movers } from '../scripts/sync-prices.mjs'
const now = Date.parse('2026-12-23T12:00:00Z'), day = a => new Date(now - a * 86400000).toISOString().slice(0, 10), S = (price, a, id = '') => ({ price, date: day(a), url: 'https://www.ebay.com/itm/1234567890' + (id || String(price).padStart(2, '0')).slice(-2) })
const card = { name: 'Test', set: 'Set', number: '4/102', variants: [{ label: 'Normal', tcg: 1, cm: 9 }, { label: 'Reverse holo', tcg: 1, cm: 9 }, { label: 'Holo · 1st Edition', tcg: 2, cm: 0 }] }
const prices = { tcg: { updated: day(0), p: { 1: { N: [1000, 800, 1200, 2, 5, 950, 1010], R: [2500, 2000, 2600] }, 2: { UH: [90000, 1, 1] }, 3: { N: [null, 700, 900] } } }, cm: { updated: day(0), p: { 9: [800, 700, 750, 780, 100, 2000, 1900, 1950, 1980, 900] } }, fx: { usd: 1.1, day: day(0) } }
const item = (o = {}) => C.cleanItem({ id: 'a-1', ...o })
test('finishes never borrow each other\'s price', () => {
  assert.equal(C.pickSub('Normal', { N: 1, R: 1 }).code, 'N'); assert.equal(C.pickSub('Reverse holo', { N: 1 }, true), null)
  assert.equal(C.pickSub('Holo · 1st Edition', { UH: 1 }), null); assert.equal(C.pickSub('Holo · Shadowless', { '1H': 1, UH: 1 }).code, 'UH')
  assert.deepEqual(C.pickSub('Normal · Cosmos foil', { H: 1 }), { code: 'H', exact: false })
})
test('marketplace price, currency conversion and provenance', () => {
  const m = C.marketFor(card, 0, prices); assert.equal(m.points[0].usd, 10); assert.equal(m.points[1].currency, 'EUR'); assert.ok(Math.abs(m.points[1].usd - 8.8) < 1e-9)
  assert.ok(Math.abs(C.marketFor(card, 1, prices).points[1].usd - 22) < 1e-9)
  assert.equal(C.valuation(item({ v: 0 }), 'Raw', card, prices, now).value, 10)
})
test('missing data stays missing', () => {
  const r = C.valuation(item({ v: 2 }), 'Raw', card, prices, now); assert.equal(r.value, null); assert.equal(r.level, 0)
  assert.equal(C.valuation(item(), 'PSA 10', card, prices, now).value, null)
  const ask = C.valuation(item(), 'Raw', { ...card, variants: [{ label: 'Normal', tcg: 3, cm: 0 }] }, prices, now); assert.equal(ask.value, null); assert.equal(ask.asking.usd, 7)
  assert.equal(C.valuation(item(), 'Raw', card, null, now).value, null); assert.equal(C.valuation(item(), 'Raw', undefined, prices, now).value, null)
})
test('one provider down still prices the card, with lower confidence', () => { const both = C.valuation(item(), 'Raw', card, prices, now), one = C.valuation(item(), 'Raw', card, { ...prices, cm: undefined }, now); assert.equal(one.value, 10); assert.ok(one.level < both.level) })
test('stale prices and worn cards lower confidence', () => {
  const old = { ...prices, tcg: { ...prices.tcg, updated: day(12) } }; assert.ok(C.valuation(item(), 'Raw', card, old, now).stale)
  assert.equal(C.valuation(item({ condition: 'Damaged' }), 'Raw', card, prices, now).level, 1)
})
test('a market price far below every asking price is not trusted', () => {
  const p = { ...prices, tcg: { updated: day(0), p: { 2: { '1H': [50000, 10000000, 10000000] } } } }, r = C.valuation(item({ v: 2 }), 'Raw', card, p, now); assert.equal(r.value, null); assert.match(r.why[0], /out of date/)
  const q = { ...prices, tcg: { updated: day(0), p: { 1: { N: [1000, 1900, 2000] } } } }; assert.equal(C.valuation(item(), 'Raw', card, q, now).level, 1)
})
test('sales value: weighting, thin periods, outliers, currency-free', () => {
  assert.equal(C.valueFromSales([], now).value, null); assert.equal(C.valueFromSales([S(50, 3)], now).value, 50)
  const steady = [40, 60, 70, 80, 85, 100, 120, 140].map((a, i) => S(100 + i, a)); const v = C.valueFromSales([...steady, S(180, 2)], now).value; assert.ok(v < 115, 'one recent sale must not dominate: ' + v)
  const r = C.valueFromSales([S(10, 1), S(11, 2), S(10.5, 3), S(9.8, 4), S(10.2, 5), S(400, 6)], now); assert.equal(r.excluded.length, 1); assert.ok(r.value < 12)
  assert.equal(C.flagOutliers([S(10, 90), S(11, 80), S(10, 70), S(10, 60), S(30, 3), S(31, 2), S(32, 1)]).filter(s => s.flag).length, 0, 'a real jump backed by several sales is kept')
  const old = C.valueFromSales([S(70, 300), S(80, 250), S(90, 10)], now); assert.equal(old.window, 365); assert.equal(C.valueFromSales([S(70, 500)], now).value, null); assert.ok(C.valueFromSales([S(70, 500)], now).stale)
})
test('grading maths', () => {
  const f = { grading: 20, shipTo: 5, shipBack: 5, insurance: 0, other: 0, sellPct: 10, sellFlat: 0 }, r = C.gradingRow(200, 100, 50, f)
  assert.equal(r.net, 150); assert.equal(r.vsRaw, 60); assert.equal(r.profit, 100); assert.equal(r.roi, 125); assert.equal(C.breakEven(100, f), 133.34)
  assert.ok(Math.abs(C.gradingRow(133.34, 100, null, f).vsRaw) < .01); assert.equal(C.gradingRow(undefined, 1, 1, f), null)
  assert.ok(C.expected([50, 40], [r, r]).error); assert.equal(C.expected([50, 50], [r, r]).net, 150); assert.ok(C.expected([50, 50], [r, null]).error)
})
test('links are validated', () => {
  assert.equal(C.saleLink('https://www.ebay.com/itm/123456789012?x=1'), 'https://www.ebay.com/itm/123456789012')
  for (const u of ['https://ebay.com.evil.test/itm/123456789012', 'https://www.ebay.com/sch/i.html', 'javascript:alert(1)', 'http://www.ebay.com/itm/123456789012']) assert.equal(C.saleLink(u), null)
  assert.ok(C.ebaySold(card, item(), 'PSA 10').includes('LH_Sold=1'))
})
test('collector numbers from noisy text', () => {
  const c = [{ id: 'a', number: '4', total: 102 }, { id: 'b', number: '4', total: 130 }, { id: 'c', number: 'TG05', total: 196 }, { id: 'd', number: 'SWSH123', total: 0 }]
  assert.equal(C.readNumber('© 1999  4/102 *', c), 'a'); assert.equal(C.readNumber('004 / 130', c), 'b'); assert.equal(C.readNumber('TG05/TG30', c), 'c'); assert.equal(C.readNumber('SWSH123', c), 'd'); assert.equal(C.readNumber('garbage', c), null)
})
test('old collections migrate without loss', () => {
  const old = [{ uid: 'u1', id: 'a-1', name: 'Test', set: 'Set', number: '4/102', variant: 'Reverse holo', extra: 'stamp', qty: 3, binder: 'B', cost: 5, target: 9, watch: true, scans: [1], sales: { Raw: [S(12, 3)], 'PSA 9': [S(80, 9)] }, created: 5 }, { id: 'gone-9', name: 'Lost', variant: 'Other' }, null]
  const m = C.migrateV1(old, id => id === 'a-1' ? card : undefined); assert.equal(m.length, 2); assert.equal(m[0].v, 1); assert.equal(m[0].qty, 3); assert.equal(m[0].sales['PSA 9'][0].price, 80); assert.equal(m[1].legacy.name, 'Lost')
})
test('add, backup and restore do not duplicate', () => {
  const a = item({ qty: 1 }), two = C.addItems([a], [item({ qty: 2 })]); assert.equal(two.length, 1); assert.equal(two[0].qty, 3); assert.equal(C.addItems([a], [item({ v: 1 })]).length, 2)
  const back = { app: 'cardrank', items: [a, item({ id: 'b-2' }), { id: '<img>' }] }, r = C.mergeBackup([a], back); assert.deepEqual([r.added, r.merged, r.skipped], [1, 1, 1]); assert.equal(C.mergeBackup(r.items, back).items.length, 2)
  assert.throws(() => C.mergeBackup([], { items: [] })); assert.throws(() => C.mergeBackup([], 'x'))
  assert.equal(C.cleanItem({ id: 'a-1', qty: -4, cost: 'x', sales: { Raw: [{ price: -1 }] } }).qty, 1)
})
test('spreadsheet export cannot inject formulas', () => assert.equal(C.csv([['=1+1', 'a,b', -5]]), "'=1+1,\"a,b\",-5"))
test('history storage', () => {
  const h = { d: [], s: {} }; addSnapshot(h, day(1), new Map([['1N', 1000]])); addSnapshot(h, day(8), new Map([['1N', 500], ['2N', 7]])); assert.deepEqual(h.d, [day(8), day(1)]); assert.deepEqual(h.s['1N'], [500, 1000]); assert.deepEqual(h.s['2N'], [7, null])
  const days = Array.from({ length: 600 }, (_, i) => day(599 - i)), k = thin(days, now); assert.ok(k.length > 85 && k.length < 110); assert.deepEqual(thin(k.map(i => days[i]), now).length, k.length, 'thinning is stable')
  const mv = movers([{ d: [day(7), day(6), day(1), day(0)], s: { '1N': [1000, 1000, 2000, 2000], '2N': [1000, 1000, 90000, 90000] } }], { 1: { N: [2000, 1800, 2200] }, 2: { N: [90000, 1000, 1100] } }); assert.equal(mv.up7.length, 1); assert.equal(mv.up7[0][2], 100)
})
test('large collections stay fast', () => { const t = Date.now(), its = Array.from({ length: 5000 }, () => item()); for (const i of its) C.valuation(i, 'Raw', card, prices, now); assert.ok(Date.now() - t < 2000) })
