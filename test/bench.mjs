// usage: node test/bench.mjs <data-dir> <scene-dir> [report.json]
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const require = createRequire(import.meta.url), V = require('../js/vision.js')
const [, , data, dir, report] = process.argv
let cv = require('../vendor/opencv.js'); if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise(r => cv.onRuntimeInitialized = r)
const bin = readFileSync(data + '/art.bin'), meta = JSON.parse(readFileSync(data + '/art.json', 'utf8')), cat = JSON.parse(readFileSync(data + '/catalog.json', 'utf8'))
const ix = V.loadIndex(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length))
const name = new Map(cat.cards.map(c => [cat.sets[c[0]][0] + '-' + c[1], c[2]])), rows = {}, right = [], wrong = [], lists = []
for (const s of JSON.parse(readFileSync(dir + '/scenes.json', 'utf8'))) {
  const r = V.analyze(cv, { data: readFileSync(dir + '/' + s.file), width: s.w, height: s.h }, ix), R = rows[s.name] ??= { cards: 0, found: 0, sameName: 0, exact: 0, inTop12: 0, falseBoxes: 0, ms: 0, photos: 0 }
  R.photos++; R.ms += r.ms; const used = new Set()
  for (const t of s.truth) {
    R.cards++; const q = t.quad, m = r.cards.find(c => !used.has(c) && V.overlap(c.quad, q) > .85 && V.dims(c.quad)[1] > V.dims(V.normalize(q))[1] * .85 && V.dims(c.quad)[1] < V.dims(V.normalize(q))[1] * 1.15)
    if (!m) { if (process.env.V) console.log('MISS', s.name, s.file, t.id, name.get(t.id)); continue }
    used.add(m); R.found++; const ok = name.get(m.top[0].id) === name.get(t.id) && m.matched; if (ok) R.sameName++; if (m.top[0].id === t.id && m.matched) R.exact++; if (m.top.some(x => x.id === t.id)) R.inTop12++
    if (m.matched) (ok ? right : wrong).push(m.sim); const o = m.top.find(x => name.get(x.id) !== name.get(m.top[0].id)); if (ok) lists.push(m.sim - (o?.s ?? 0))
    if (process.env.V && !ok) console.log('WRONG', s.name, s.file, t.id, name.get(t.id), '->', m.top[0], name.get(m.top[0].id), m.matched)
  }
  R.falseBoxes += r.cards.length - used.size
}
const pct = (a, p) => { a = [...a].sort((x, y) => x - y); return a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(3) : null }, all = { cards: 0, found: 0, sameName: 0, exact: 0, inTop12: 0, falseBoxes: 0, ms: 0, photos: 0 }
for (const r of Object.values(rows)) for (const k in all) all[k] += r[k]
console.table(Object.fromEntries([...Object.entries(rows), ['TOTAL', all]].map(([k, r]) => [k, { cards: r.cards, 'found %': +(100 * r.found / r.cards).toFixed(1), 'name %': +(100 * r.sameName / r.cards).toFixed(1), 'exact print %': +(100 * r.exact / r.cards).toFixed(1), 'in top 12 %': +(100 * r.inTop12 / r.cards).toFixed(1), 'false boxes': r.falseBoxes, 's/photo': +(r.ms / r.photos / 1000).toFixed(1) }])))
const sims = { right: [.01, .05, .5].map(p => pct(right, p)), wrong: wrong.sort().reverse().slice(0, 10), marginRight: [.01, .05, .5].map(p => pct(lists, p)) }
console.log(JSON.stringify(sims)); if (report) writeFileSync(report, JSON.stringify({ ran: new Date().toISOString(), note: 'Synthetic scenes composed from reference images, not real photographs. Timings from Node on the test machine.', indexSelfTest: meta.selfTest, scenes: rows, total: all, similarity: sims }, null, 1))
