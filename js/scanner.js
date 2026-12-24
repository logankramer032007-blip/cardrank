// Photo queue: decode, recognise in a worker, settle the printing, read numbers only when needed.
import * as D from './data.js'
import { readNumber } from './core.js'
let worker, readyP, seq = 0; const calls = new Map()
const MAX = (navigator.deviceMemory || 4) < 4 ? 2400 : 3400, MAXBYTES = 60e6
function call(msg, transfer = [], onProgress) {
  return new Promise((ok, no) => { const id = ++seq; calls.set(id, { ok, no, onProgress }); worker.postMessage({ ...msg, id }, transfer) })
}
function start() {
  worker = new Worker('js/worker.js?v=6')
  worker.onmessage = ({ data: m }) => { const c = calls.get(m.id); if (!c) return; if (m.type === 'progress') return c.onProgress?.(m); calls.delete(m.id); m.type === 'error' ? c.no(Error(m.message)) : c.ok(m) }
  worker.onerror = e => { for (const c of calls.values()) c.no(Error(e.message || 'Recognition engine could not start')); calls.clear(); worker = null; readyP = null }
}
/** Loads the engine and artwork index once. Called early so the first scan is quick. */
export const prepare = () => readyP ??= (async () => { start(); const [meta, bin] = await Promise.all([D.load('art.json'), D.load('art.bin', 'buf'), D.catalog()]); const copy = bin.slice(0); const r = await call({ type: 'init', meta, bin: copy }, [copy]); return r.n })().catch(e => { worker?.terminate(); worker = null; readyP = null; throw e })
export function stop() { worker?.terminate(); worker = null; readyP = null; for (const c of calls.values()) c.no(Object.assign(Error('Cancelled'), { cancelled: true })); calls.clear() }

export async function decode(file, turns = 0) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '')) throw Error('That file is not an image.')
  if (file.size > MAXBYTES) throw Error('That image is over 60 MB.')
  let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { throw Error(/hei[cf]/i.test(file.type + file.name) ? 'This browser cannot open HEIC photos. Save it as JPEG and try again.' : 'That image could not be opened.') }
  if (bmp.width < 200 || bmp.height < 200) { bmp.close(); throw Error('That image is too small to read.') }
  const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k), c = document.createElement('canvas'), odd = turns % 2
  c.width = odd ? h : w; c.height = odd ? w : h; const x = c.getContext('2d', { willReadFrequently: true }); x.translate(c.width / 2, c.height / 2); x.rotate(turns * Math.PI / 2); x.drawImage(bmp, -w / 2, -h / 2, w, h); bmp.close(); return c
}
const jpeg = (c, max, q = .82) => new Promise(ok => { const k = Math.min(1, max / Math.max(c.width, c.height)), o = document.createElement('canvas'); o.width = Math.round(c.width * k); o.height = Math.round(c.height * k); o.getContext('2d').drawImage(c, 0, 0, o.width, o.height); o.toBlob(b => { o.width = 0; ok(b) }, 'image/jpeg', q) })
const thumb = d => { const c = document.createElement('canvas'), o = document.createElement('canvas'); c.width = 245; c.height = 342; c.getContext('2d').putImageData(new ImageData(d, 245, 342), 0, 0); o.width = 123; o.height = 171; o.getContext('2d').drawImage(c, 0, 0, 123, 171); return o.toDataURL('image/jpeg', .8) }

const OCR_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F'
let ocrP
const ocr = () => ocrP ??= (async () => {
  if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'; s.integrity = OCR_SRI; s.crossOrigin = 'anonymous'; s.onload = ok; s.onerror = () => no(Error('Text reader unavailable')); document.head.append(s) })
  const w = await Tesseract.createWorker('eng'); await w.setParameters({ tessedit_char_whitelist: '0123456789/ABCDEFGHIJKLMNOPQRSTUVWXYZ', tessedit_pageseg_mode: '6' }); return w
})().catch(e => { ocrP = null; throw e })

export async function freeOcr() { const p = ocrP; ocrP = null; try { (await p)?.terminate() } catch {} }

function firstFinish(card, prices) { // the plainest finish that has a price
  const has = v => (v.tcg && prices?.tcg?.p[v.tcg]) || (v.cm && prices?.cm?.p[v.cm]), plain = v => !/stamp|Jumbo|1st Edition|Error/i.test(v.label), i = card.variants.findIndex(v => plain(v) && has(v)); return i >= 0 ? i : Math.max(0, card.variants.findIndex(plain))
}
export const defaultFinish = firstFinish

// Below this similarity the best match is a guess: in the benchmark every wrong match scored under .71 and 99% of right ones over .83.
const WEAK = .74
/** Chooses the finish. Rainbow shine outside the picture means reverse holo, if this card was printed that way. */
export function pickFinish(c, prices) {
  const card = D.card(c.id); c.v = firstFinish(card, prices); c.looks = false; if (!c.shiny) return
  const rev = card.variants.findIndex(v => v.label === 'Reverse holo'); if (rev >= 0) { c.v = rev; c.looks = true }
}
function toCard(r, extra, prices) {
  const cands = r.top.map(t => t.id).filter(id => D.card(id)), c = { quad: r.quad, top: cands, sim: r.sim, crop: thumb(extra.crop), footer: r.matched ? extra.footer : null, weak: r.matched && r.sim < WEAK, state: !r.matched || !cands.length || r.sim < WEAK ? 'none' : r.sure ? 'ok' : 'check', near: r.top.filter(t => t.score !== undefined).map(t => t.id) }
  c.shiny = !!r.shiny; if (c.state !== 'none') { c.id = cands[0]; pickFinish(c, prices) }
  c.why = c.state === 'ok' ? 'Artwork matches one printing' : c.state === 'check' ? 'Artwork matches, but this picture was printed more than once' : 'No match in the English catalog'
  if (c.state === 'check' && c.near.length < 2) c.why = 'Weak match. Compare it with your card.'
  if (c.weak) c.why = 'Not sure what this is, so it is not priced. Pick the card, or retake the photo with less glare.'
  return c
}
/** Black text on white from one corner of the strip: subtracts the local background, so card colour and foil fade out. */
function corner(f, right, light) {
  const x0 = Math.round(f.width * (right ? .5 : .045)), w = Math.round(f.width * .455), y0 = Math.round(f.height * .22), h = Math.round(f.height * .74), g = new Float32Array(w * h), I = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { const i = ((y + y0) * f.width + x + x0) * 4; row += g[y * w + x] = .3 * f.data[i] + .6 * f.data[i + 1] + .1 * f.data[i + 2]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row } }
  const r = 16, d = new Float32Array(w * h), out = new ImageData(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = Math.max(0, x - r), b = Math.min(w, x + r), c = Math.max(0, y - r), e = Math.min(h, y + r), m = (I[e * (w + 1) + b] - I[c * (w + 1) + b] - I[e * (w + 1) + a] + I[c * (w + 1) + a]) / ((b - a) * (e - c)); d[y * w + x] = Math.max(0, light ? g[y * w + x] - m : m - g[y * w + x]) }
  const top = [...d].sort((a, b) => b - a)[Math.floor(w * h * .02)] || 1
  for (let i = 0; i < w * h; i++) { const v = 255 - Math.min(255, Math.max(0, d[i] / top * 1.5 - .35) * 255); out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v; out.data[i * 4 + 3] = 255 }
  const k = document.createElement('canvas'), o = document.createElement('canvas'); k.width = w; k.height = h; k.getContext('2d').putImageData(out, 0, 0); o.width = w * 1.6 + 40; o.height = h * 1.6 + 40; const t = o.getContext('2d'); t.fillStyle = '#fff'; t.fillRect(0, 0, o.width, o.height); t.imageSmoothingQuality = 'high'; t.drawImage(k, 20, 20, w * 1.6, h * 1.6); return o
}
async function readFooters(job, cards, prices, update) {
  const todo = cards.filter(c => c.footer && (c.state === 'check' || c.weak)); if (!todo.length) return
  let w; try { w = await ocr() } catch { return }
  for (const c of todo) {
    if (job.cancelled) return
    try {
      const near = [...new Set([...c.near, ...c.top.slice(0, 12)])].map(D.card).filter(Boolean).map(x => ({ id: x.id, number: x.localId, total: x.total })); let hit = null
      for (const [right, light] of [[true, false], [false, false], [false, true], [true, true]]) { const { data } = await w.recognize(corner(c.footer, right, light)); if (hit = readNumber(data.text, near)) break }
      if (hit && (c.state === 'check' || c.weak) && !c.edited) { c.id = hit; pickFinish(c, prices); c.state = 'ok'; c.weak = false; c.why = 'Artwork matches and the printed number was read'; c.top = [hit, ...c.top.filter(x => x !== hit)] }
    } catch {} finally { c.footer = null }
    update()
  }
}
/** Scans one job. job: {file, turns}. update() is called whenever something worth showing changes. */
export async function scan(job, update) {
  const prices = await D.prices().catch(() => null)
  job.stage = 'Opening photo'; update(); const canvas = await decode(job.file, job.turns || 0)
  job.w = canvas.width; job.h = canvas.height; job.preview = await jpeg(canvas, 1600); if (job.url) URL.revokeObjectURL(job.url); job.url = URL.createObjectURL(job.preview); job.stage = 'Loading card index'; update()
  await prepare(); if (job.cancelled) throw Object.assign(Error('Cancelled'), { cancelled: true })
  const im = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height); canvas.width = canvas.height = 0
  job.stage = 'Looking for cards'; job.found = 0; update(); const t = performance.now()
  const r = await call({ type: 'scan', image: { data: im.data, width: im.width, height: im.height }, series: series() }, [im.data.buffer], m => { if (m.stage === 'found') job.found = m.v; job.stage = m.stage === 'versions' ? 'Comparing printings' : 'Looking for cards'; update() })
  job.cards = r.cards.map((c, i) => toCard(c, r.extra[i], prices)); job.ms = Math.round(performance.now() - t); job.stage = 'Reading card numbers'; update()
  await readFooters(job, job.cards, prices, update); job.stage = ''; job.done = true; for (const c of job.cards) c.footer = null
  return job
}
/** Re-reads a corrected or newly drawn region. */
export async function scanRegion(job, quad, update) {
  const prices = await D.prices().catch(() => null), canvas = await decode(job.file, job.turns || 0); await prepare()
  const k = canvas.width / job.w, im = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height); canvas.width = 0
  const r = await call({ type: 'scan', image: { data: im.data, width: im.width, height: im.height }, quads: [quad.map(p => p.map(v => v * k))], series: series() }, [im.data.buffer]); if (!r.cards.length) return null
  const c = toCard(r.cards[0], r.extra[0], prices); c.quad = c.quad.map(p => p.map(v => v / k)); await readFooters(job, [c], prices, () => {}); c.footer = null; update?.(); return c
}
let seriesMap; const series = () => seriesMap ??= Object.fromEntries(D.allSets().map(s => [s.id, s.serieId]))
