/* Recognition worker: photos are read here and never leave the device. */
importScripts('vision.js?v=4', '../vendor/opencv.js')
let engine, readyP, ix, meta
// The OpenCV module may carry a then() method, so it must never be returned from an async function.
const ready = () => readyP ??= new Promise((ok, no) => {
  const c = self.cv, done = m => { delete m.then; engine = m; ok() }
  if (c instanceof Promise) c.then(done, no); else if (c.Mat) done(c); else c.onRuntimeInitialized = () => done(c)
})
const refs = new Map()
async function loadRef(url) {
  if (!url) return null
  if (!refs.has(url)) { if (refs.size > 150) refs.clear(); refs.set(url, (async () => { const r = await fetch(url, { signal: AbortSignal.timeout(6000) }); if (!r.ok) return null; const b = await createImageBitmap(await r.blob()), c = new OffscreenCanvas(245, 342), x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#606060'; x.fillRect(0, 0, 245, 342); x.drawImage(b, 0, 0, 245, 342); b.close(); return x.getImageData(0, 0, 245, 342).data })().catch(() => null)) }
  return refs.get(url)
}
self.onmessage = async ({ data: m }) => {
  try {
    await ready(); const cv = engine
    if (m.type === 'init') { ix = Vision.loadIndex(m.meta, m.bin); meta = m.meta; postMessage({ id: m.id, type: 'ready', n: ix.n }); return }
    if (m.type === 'scan') {
      let last = 0; const r = Vision.analyze(cv, m.image, ix, { quads: m.quads, onProgress: (stage, v) => { if (Date.now() - last > 120 || stage === 'found') { last = Date.now(); postMessage({ id: m.id, type: 'progress', stage, v }) } } })
      postMessage({ id: m.id, type: 'progress', stage: 'versions', v: r.cards.length })
      const extra = await Vision.resolve(cv, m.image, ix, r.cards, id => { const i = ix.ids.indexOf(id); return meta.src[i] === '1' ? loadRef(refUrl(id, m.series)) : null }, OCR)
      postMessage({ id: m.id, type: 'done', ...r, extra }, extra.flatMap(e => [e.crop.buffer, ...(e.footer ? [e.footer.data.buffer] : [])]))
    }
  } catch (e) { postMessage({ id: m.id, type: 'error', message: String(e?.message || e) }) }
}
const OCR = { w: 980, h: 210 }
const refUrl = (id, series) => { const i = id.lastIndexOf('-'), s = id.slice(0, i); return series[s] ? `https://assets.tcgdex.net/en/${series[s]}/${s}/${encodeURIComponent(id.slice(i + 1))}/low.webp` : null }
