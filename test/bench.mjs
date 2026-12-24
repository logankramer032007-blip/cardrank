// usage: node test/bench.mjs <data-dir> <scene-dir> [report.json]
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const require = createRequire(import.meta.url), V = require('../js/vision.js')
const [, , data, dir, report] = process.argv
let cv = require('../vendor/opencv.js'); if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise(r => cv.onRuntimeInitialized = r)
const bin = readFileSync(data + '/art.bin'), meta = JSON.parse(readFileSync(data + '/art.json', 'utf8')), cat = JSON.parse(readFileSync(data + '/catalog.json', 'utf8'))
const ix = V.loadIndex(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length))
let sharp; try { sharp = (await import('sharp')).default } catch {}
const serie = new Map(cat.sets.map(s => [s[0], s[2]])), cache = new Map()
const loadRef = id => { if (!sharp || meta.src?.[ix.ids.indexOf(id)] !== '1') return null; if (!cache.has(id)) cache.set(id, (async () => { const i = id.lastIndexOf('-'), s = id.slice(0, i), r = await fetch(`https://assets.tcgdex.net/en/${serie.get(s)}/${s}/${encodeURIComponent(id.slice(i + 1))}/low.webp`, { headers: { 'User-Agent': 'CardRank/2.0' } }); return r.ok ? new Uint8ClampedArray(await sharp(Buffer.from(await r.arrayBuffer())).flatten({ background: '#606060' }).resize(245, 342, { fit: 'fill' }).ensureAlpha().raw().toBuffer()) : null })().catch(() => null)); return cache.get(id) }
const name = new Map(cat.cards.map(c => [cat.sets[c[0]][0] + '-' + c[1], c[2]])), rows = {}, right = [], wrong = [], lists = [], printed = [], foil = {}, resc = [0, 0]
for (const s of JSON.parse(readFileSync(dir + '/scenes.json', 'utf8'))) {
  const r = V.analyze(cv, { data: readFileSync(dir + '/' + s.file), width: s.w, height: s.h }, ix); for (const c of r.cards) c.first = c.top[0].id; const t1 = Date.now(); await V.resolve(cv, { data: readFileSync(dir + '/' + s.file), width: s.w, height: s.h }, ix, r.cards, loadRef); r.ms += Date.now() - t1; const R = rows[s.name] ??= { cards: 0, found: 0, sameName: 0, exact: 0, artOnly: 0, sure: 0, sureWrong: 0, inTop12: 0, falseBoxes: 0, ms: 0, photos: 0 }
  R.photos++; R.ms += r.ms; const used = new Set()
  for (const t of s.truth) {
    R.cards++; const q = t.quad, m = r.cards.find(c => !used.has(c) && V.overlap(c.quad, q) > .85 && V.dims(c.quad)[1] > V.dims(V.normalize(q))[1] * .85 && V.dims(c.quad)[1] < V.dims(V.normalize(q))[1] * 1.15)
    if (!m) { if (process.env.V) console.log('MISS', t.foil || '', s.name, s.file, t.id, name.get(t.id)); continue }
    used.add(m); R.found++; const ok = name.get(m.top[0].id) === name.get(t.id) && m.matched; if (ok) R.sameName++; if (m.top[0].id === t.id && m.matched) R.exact++; if (m.first === t.id && m.matched) R.artOnly++; if (m.sure) { R.sure++; if (m.top[0].id !== t.id) { R.sureWrong++; if (process.env.V) console.log('SURE BUT WRONG', t.id, name.get(t.id), '->', m.top.slice(0, 3), m.gap) } } if (m.top.some(x => x.id === t.id)) R.inTop12++
    if (ok && m.foil) (foil[t.foil || 'none'] ??= []).push(m.foil); if (m.rescued) { resc[ok ? 0 : 1]++; if (process.env.V && !ok) console.log('RESCUE WRONG', t.id, m.art) } if (!ok && process.env.V) console.log('ART', t.foil, m.sim, m.art)
    if (m.matched) (ok ? right : wrong).push(m.sim); const o = m.top.find(x => name.get(x.id) !== name.get(m.top[0].id)); if (ok) lists.push(m.sim - (o?.s ?? 0))
    if (process.env.V && !ok) console.log('WRONG', s.name, s.file, t.id, name.get(t.id), '->', m.top[0], name.get(m.top[0].id), m.matched)
  }
  if (process.env.V) for (const c of r.cards) if (!used.has(c)) console.log('EXTRA', s.name, s.file, s.w, s.h, 'matched', c.matched, c.sim, name.get(c.top[0].id), JSON.stringify(c.quad.map(p => p.map(Math.round))), 'near', JSON.stringify(s.truth.map(t => [t.id, +V.overlap(c.quad, t.quad).toFixed(2)]).filter(x => x[1])))
  if (process.env.V) { const m = new cv.Mat(s.h, s.w, cv.CV_8UC4); m.data.set(readFileSync(dir + '/' + s.file)); const S = new V.Sampler(cv, m); for (const t of s.truth) printed.push(V.detail(S.warp(V.normalize(t.quad), 64, 88))); S.free(); m.delete() }
  R.falseBoxes += r.cards.length - used.size
}
const pct = (a, p) => { a = [...a].sort((x, y) => x - y); return a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(3) : null }, all = { cards: 0, found: 0, sameName: 0, exact: 0, artOnly: 0, sure: 0, sureWrong: 0, inTop12: 0, falseBoxes: 0, ms: 0, photos: 0 }
for (const r of Object.values(rows)) for (const k in all) all[k] += r[k]
console.table(Object.fromEntries([...Object.entries(rows), ['TOTAL', all]].map(([k, r]) => [k, { cards: r.cards, 'found %': +(100 * r.found / r.cards).toFixed(1), 'name %': +(100 * r.sameName / r.cards).toFixed(1), 'art only exact %': +(100 * r.artOnly / r.cards).toFixed(1), 'exact print %': +(100 * r.exact / r.cards).toFixed(1), 'auto-accepted %': +(100 * r.sure / r.cards).toFixed(1), 'auto-accepted but wrong': r.sureWrong, 'in top 12 %': +(100 * r.inTop12 / r.cards).toFixed(1), 'false boxes': r.falseBoxes, 's/photo': +(r.ms / r.photos / 1000).toFixed(1) }])))
const sims = { weakShare: +(100 * right.filter(x => x < .74).length / right.length).toFixed(1), printedDetail: [0, .01, .05, .5].map(p => pct(printed, p)), right: [.01, .05, .5].map(p => pct(right, p)), wrong: wrong.sort().reverse().slice(0, 10), marginRight: [.01, .05, .5].map(p => pct(lists, p)) }
for (const [k, a] of Object.entries(foil)) console.log('FOIL', k, a.length, 'body', [.05, .25, .5, .75, .95, .99].map(p => pct(a.map(x => x.body), p)).join(' '), 'art', [.05, .25, .5, .75, .95, .99].map(p => pct(a.map(x => x.art), p)).join(' ')); console.log('RESCUED right/wrong', resc.join('/'))
if (process.env.FOILOUT) writeFileSync(process.env.FOILOUT, JSON.stringify(foil))
console.log(JSON.stringify(sims)); if (report) writeFileSync(report, JSON.stringify({ ran: new Date().toISOString(), note: 'Synthetic scenes composed from reference images, not real photographs. Timings from Node on the test machine.', indexSelfTest: meta.selfTest, scenes: rows, total: all, similarity: sims }, null, 1))
