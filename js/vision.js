/* CardRank vision: finds and identifies every card in a photo, entirely on the device.
   Runs in a Web Worker (OpenCV.js is passed in) and in Node for benchmarks.
   Outlines only propose regions; the artwork index decides whether a region really is a card. */
(function (root) {
'use strict';
const PW = 64, PH = 88, NF = 528, RATIO = 63 / 88;
// ACCEPT/SURE are cosine similarities. test/bench reports how they behave.
const T = { ACCEPT: .60, SURE: .72, MARGIN: .06 };

function loadIndex(meta, bin) {
  const f32 = b64 => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer };
  const mean = new Float32Array(f32(meta.mean)), P = new Int16Array(f32(meta.proj)), D = meta.dim, W = new Float32Array(D * NF);
  for (let d = 0; d < D; d++) for (let i = 0; i < NF; i++) W[d * NF + i] = P[d * NF + i] * meta.scale[d] / 32767;
  const n = meta.ids.length, raw = new Int8Array(bin), E = raw, inv = new Float32Array(n), inv32 = new Float32Array(n);
  if (raw.length !== n * D) throw Error('Artwork index is damaged');
  for (let i = 0; i < n; i++) { let a = 0; for (let d = 0; d < D; d++) { a += E[i * D + d] ** 2; if (d === 39) inv32[i] = 1 / Math.sqrt(a || 1) } inv[i] = 1 / Math.sqrt(a || 1) }
  return { D, W, mean, E, inv, inv32, n, ids: meta.ids };
}

const F = new Float32Array(NF), Y = new Float32Array(352);
function features(px) { // px: RGBA 64x88
  Y.fill(0); F.fill(0, 352);
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    const i = (y * PW + x) * 4, r = px[i], g = px[i + 1], b = px[i + 2], c = 352 + (y >> 3) * 8 + (x >> 3);
    Y[(y >> 2) * 16 + (x >> 2)] += .299 * r + .587 * g + .114 * b; F[c] += r - g; F[c + 88] += (r + g) / 2 - b;
  }
  let m = 0, v = 0; for (let i = 0; i < 352; i++) m += Y[i] /= 16; m /= 352;
  for (let i = 0; i < 352; i++) v += (Y[i] - m) ** 2; const s = Math.sqrt(v / 352) + 8, k = 1.5 / (m + 24) / 64;
  for (let i = 0; i < 352; i++) F[i] = (Y[i] - m) / s;
  for (let i = 352; i < NF; i++) F[i] *= k;
  return F;
}
function embed(ix, px) {
  const f = features(px), e = new Float32Array(ix.D); let n = 0;
  for (let i = 0; i < NF; i++) f[i] -= ix.mean[i];
  for (let d = 0; d < ix.D; d++) { let a = 0; const o = d * NF; for (let i = 0; i < NF; i++) a += ix.W[o + i] * f[i]; e[d] = a; n += a * a }
  n = Math.sqrt(n) || 1; for (let d = 0; d < ix.D; d++) e[d] /= n; return e;
}
/** Printed detail relative to brightness, ignoring the outer edge. Low for tables, page film and empty pockets. */
function detail(px) {
  const b = new Float32Array(352); let m = 0; for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) b[(y >> 2) * 16 + (x >> 2)] += px[(y * PW + x) * 4 + 1] / 16;
  for (const v of b) m += v / 352; let s = 0, n = 0; for (let y = 3; y < 19; y++) for (let x = 3; x < 13; x++) { const i = y * 16 + x; s += (b[i] - (b[i - 1] + b[i + 1] + b[i - 16] + b[i + 16]) / 4) ** 2; n++ } return Math.sqrt(s / n) / (m + 20);
}
const simTo = (ix, e, i) => { let a = 0; for (let d = 0, o = i * ix.D; d < ix.D; d++) a += e[d] * ix.E[o + d]; return a * ix.inv[i] };
function search(ix, e, k) { // coarse pass on the 40 strongest dimensions, exact pass on the survivors
  const N = 120, bi = new Int32Array(N).fill(-1), bs = new Float32Array(N).fill(-9); let min = -9, at = 0, en = 0;
  for (let d = 0; d < 40; d++) en += e[d] ** 2; en = 1 / Math.sqrt(en || 1);
  for (let i = 0, o = 0; i < ix.n; i++, o += ix.D) {
    let a = 0; for (let d = 0; d < 40; d += 4) a += e[d] * ix.E[o + d] + e[d + 1] * ix.E[o + d + 1] + e[d + 2] * ix.E[o + d + 2] + e[d + 3] * ix.E[o + d + 3];
    a *= ix.inv32[i];
    if (a > min) { bs[at] = a; bi[at] = i; min = bs[0]; at = 0; for (let j = 1; j < N; j++) if (bs[j] < min) { min = bs[j]; at = j } }
  }
  return [...bi].filter(i => i >= 0).map(i => ({ i, s: simTo(ix, e, i) })).sort((a, b) => b.s - a.s).slice(0, k);
}

// ---------- geometry
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const center = q => [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
const area = q => { let a = 0; for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; a += p[0] * r[1] - r[0] * p[1] } return Math.abs(a) / 2 };
const dims = q => [(dist(q[0], q[1]) + dist(q[2], q[3])) / 2, (dist(q[1], q[2]) + dist(q[3], q[0])) / 2];
const turn = (q, k) => [0, 1, 2, 3].map(i => q[(i + k) % 4]);
function normalize(p) { // clockwise, first edge short, first corner as close to top-left as possible
  const c = center(p); let q = [...p].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  const [w, h] = dims(q); if (w > h) q = turn(q, 1);
  const r = turn(q, 2); return q[0][0] + q[0][1] * 2 <= r[0][0] + r[0][1] * 2 ? q : r;
}
const inside = (q, x, y) => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (c === 0) continue; if (s && Math.sign(c) !== s) return false; s = Math.sign(c) } return true };
function overlap(a, b) { // share of the smaller quad covered by the other, sampled
  const [s, l] = area(a) < area(b) ? [a, b] : [b, a]; let n = 0;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { const u = (i + .5) / 6, v = (j + .5) / 6, x = (1 - u) * (1 - v) * s[0][0] + u * (1 - v) * s[1][0] + u * v * s[2][0] + (1 - u) * v * s[3][0], y = (1 - u) * (1 - v) * s[0][1] + u * (1 - v) * s[1][1] + u * v * s[2][1] + (1 - u) * v * s[3][1]; if (inside(l, x, y)) n++ }
  return n / 36;
}
const affine = (q, dx, dy, sx, sy, r) => { const c = center(q), a = Math.cos(r), b = Math.sin(r); return q.map(p => { const x = (p[0] - c[0]) * sx, y = (p[1] - c[1]) * sy; return [c[0] + dx + x * a - y * b, c[1] + dy + x * b + y * a] }) };

// ---------- sampling
class Sampler { // image pyramid so small patches are not aliased
  constructor(cv, rgba) { this.cv = cv; this.levels = [rgba]; let m = rgba; while (Math.min(m.cols, m.rows) > 160) { const d = new cv.Mat(); cv.resize(m, d, new cv.Size(m.cols >> 1, m.rows >> 1), 0, 0, cv.INTER_AREA); this.levels.push(d); m = d }
    this.out = new cv.Mat(); this.src = new cv.Mat(4, 1, cv.CV_32FC2); this.dst = new cv.Mat(4, 1, cv.CV_32FC2) }
  warp(q, w, h) {
    const cv = this.cv, [a, b] = dims(q), z = Math.max(0, Math.min(this.levels.length - 1, Math.floor(Math.log2(Math.min(a / w, b / h) / 1.0)))), m = this.levels[z], fx = m.cols / this.levels[0].cols, fy = m.rows / this.levels[0].rows;
    for (let i = 0; i < 4; i++) { this.src.data32F[i * 2] = (q[i][0]) * fx - .5; this.src.data32F[i * 2 + 1] = q[i][1] * fy - .5 }
    this.dst.data32F.set([-.5, -.5, w - .5, -.5, w - .5, h - .5, -.5, h - .5]);
    const M = cv.getPerspectiveTransform(this.src, this.dst);
    cv.warpPerspective(m, this.out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE); M.delete(); return this.out.data;
  }
  free() { this.levels.slice(1).forEach(m => m.delete()); this.out.delete(); this.src.delete(); this.dst.delete() }
}

// ---------- proposals
function proposals(cv, rgba) {
  const S = Math.min(1, 1000 / Math.max(rgba.cols, rgba.rows)), small = new cv.Mat(), W = Math.round(rgba.cols * S), H = Math.round(rgba.rows * S), junk = [small], mk = () => { const m = new cv.Mat(); junk.push(m); return m };
  cv.resize(rgba, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
  const rgb = mk(), gray = mk(), hsv = mk(), ch = new cv.MatVector(), eq = mk(), blur = mk(), lab = mk();
  cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB); cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY); cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV); cv.split(hsv, ch);
  const clahe = new cv.CLAHE(3, new cv.Size(8, 8)); clahe.apply(gray, eq); clahe.delete();
  cv.GaussianBlur(eq, blur, new cv.Size(5, 5), 0);
  const quads = [], minA = W * H * .004;
  const take = bin => {
    const cs = new cv.MatVector(), hi = new cv.Mat(); cv.findContours(bin, cs, hi, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < cs.size(); i++) {
      const c = cs.get(i); if (c.rows < 4) { c.delete(); continue }
      const r = cv.boundingRect(c); if (r.width * r.height < minA || r.width * r.height > W * H * .97) { c.delete(); continue }
      const hull = new cv.Mat(), ap = new cv.Mat(); cv.convexHull(c, hull); const ha = cv.contourArea(hull), per = cv.arcLength(hull, true);
      if (ha >= minA) {
        let q = null;
        for (const e of [.015, .025, .04, .06]) { cv.approxPolyDP(hull, ap, e * per, true); if (ap.rows === 4) { q = [0, 1, 2, 3].map(j => [ap.data32S[j * 2], ap.data32S[j * 2 + 1]]); break } if (ap.rows < 4) break }
        const rr = cv.minAreaRect(hull), ra = rr.size.width * rr.size.height;
        const add = p => { p = normalize(p); const [w, h] = dims(p), k = w / h; if (k > .56 && k < .9 && area(p) >= minA && area(p) < W * H * .95) quads.push(p.map(v => [v[0] / S, v[1] / S])) };
        if (q && area(q) > ha * .85) add(q);
        if (ha / ra > .82) { const t = rr.angle * Math.PI / 180, a = Math.cos(t) / 2, b = Math.sin(t) / 2, w = rr.size.width, h = rr.size.height, x = rr.center.x, y = rr.center.y; add([[x - a * w + b * h, y - b * w - a * h], [x + a * w + b * h, y + b * w - a * h], [x + a * w - b * h, y + b * w + a * h], [x - a * w - b * h, y - b * w + a * h]]) }
      }
      hull.delete(); ap.delete(); c.delete();
    }
    cs.delete(); hi.delete();
  };
  const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)), k5 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)); junk.push(k3, k5);
  const bin = mk(), t = mk(), sat = ch.get(1), sb = mk(); junk.push(sat); cv.GaussianBlur(sat, sb, new cv.Size(5, 5), 0);
  for (const [src, lo, hi] of [[blur, 20, 60], [blur, 50, 140], [blur, 100, 220], [sb, 30, 90]]) { cv.Canny(src, bin, lo, hi); cv.dilate(bin, t, k3); take(t); if (hi === 140) { cv.morphologyEx(bin, t, cv.MORPH_CLOSE, k5); take(t) } }
  // distance from the background colour at the frame edge
  const b = [[], [], []]; for (let x = 0; x < W; x += 3) for (const y of [1, H - 2]) { const o = (y * W + x) * 3; for (let j = 0; j < 3; j++) b[j].push(rgb.data[o + j]) } for (let y = 0; y < H; y += 3) for (const x of [1, W - 2]) { const o = (y * W + x) * 3; for (let j = 0; j < 3; j++) b[j].push(rgb.data[o + j]) }
  const bg = b.map(v => v.sort((p, q) => p - q)[v.length >> 1]), dm = new cv.Mat(H, W, cv.CV_8UC1); junk.push(dm);
  for (let i = 0, o = 0; i < W * H; i++, o += 3) dm.data[i] = Math.min(255, Math.hypot(rgb.data[o] - bg[0], rgb.data[o + 1] - bg[1], rgb.data[o + 2] - bg[2]));
  for (const th of [25, 45, 75]) { cv.threshold(dm, bin, th, 255, cv.THRESH_BINARY); cv.morphologyEx(bin, t, cv.MORPH_CLOSE, k5); cv.morphologyEx(t, bin, cv.MORPH_OPEN, k5); take(bin) }
  cv.threshold(blur, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU); take(bin); cv.bitwise_not(bin, t); take(t);
  cv.adaptiveThreshold(blur, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, 41, 4); take(bin); cv.bitwise_not(bin, t); take(t);
  for (let i = ch.size() - 1; i >= 0; i--) { const m = ch.get(i); m.delete() } ch.delete(); junk.forEach(m => { try { m.delete() } catch {} });
  // group near-identical outlines
  const groups = [];
  for (const q of quads) { const c = center(q), [w, h] = dims(q); const g = groups.find(g => dist(g.c, c) < g.h * .035 && Math.abs(g.h - h) < g.h * .05 && Math.abs(g.w - w) < g.w * .06); if (g) g.n++; else groups.push({ q, c, w, h, n: 1 }) }
  return groups.sort((a, b) => b.n - a.n || b.w - a.w);
}

function analyze(cv, img, ix, opt = {}) { // img: {data,width,height}
  const rgba = cv.matFromImageData ? cv.matFromImageData(img) : (() => { const m = new cv.Mat(img.height, img.width, cv.CV_8UC4); m.data.set(img.data); return m })();
  const S = new Sampler(cv, rgba), W = img.width, H = img.height, tick = opt.onProgress || (() => {}), t0 = Date.now();
  let evals = 0;
  const emb = q => (evals++, embed(ix, S.warp(q, PW, PH)));
  const look = q => { let best = null; for (const k of [0, 2]) { const p = turn(q, k), r = search(ix, emb(p), 24); if (!best || r[0].s > best.top[0].s) best = { q: p, top: r } } return best };
  const bestOf = (e, ids) => { let m = -1; for (const i of ids) { const s = simTo(ix, e, i); if (s > m) m = s } return m };
  function refine(c, rounds = 3) { // move the corners to where the artwork matches best
    let ids = c.top.slice(0, 12).map(x => x.i), q = c.q, s = c.top[0].s, st = .02;
    for (let r = 0; r < rounds; r++, st /= 1.9) {
      let moved = true, guard = 0;
      while (moved && guard++ < 3) {
        moved = false; const [w, h] = dims(q);
        const tries = [[st * w, 0, 1, 1, 0], [-st * w, 0, 1, 1, 0], [0, st * h, 1, 1, 0], [0, -st * h, 1, 1, 0], [0, 0, 1 + st, 1 + st, 0], [0, 0, 1 - st, 1 - st, 0], [0, 0, 1 + st, 1, 0], [0, 0, 1 - st, 1, 0], [0, 0, 1, 1 + st, 0], [0, 0, 1, 1 - st, 0], [0, 0, 1, 1, st], [0, 0, 1, 1, -st]];
        for (const a of tries) { const p = affine(q, ...a), v = bestOf(emb(p), ids); if (v > s + .002) { s = v; q = p; moved = true } }
        for (let k = 0; k < 4; k++) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const p = q.map(v => [...v]); p[k][0] += dx * st * w; p[k][1] += dy * st * h; const v = bestOf(emb(p), ids); if (v > s + .002) { s = v; q = p; moved = true } }
      }
      const e = emb(q); c.top = search(ix, e, 24); ids = c.top.slice(0, 12).map(x => x.i); s = c.top[0].s;
    }
    c.q = q; return c;
  }
  let props = opt.quads ? opt.quads.map(q => ({ q: normalize(q), n: 9 })) : proposals(cv, rgba).slice(0, 260);
  tick('detect', 0);
  const found = [], shapes = [];
  const clash = (q, list, t = .3) => list.some(o => overlap(q, o.q) > t);
  let scored = props.map((p, i) => { if (i % 40 === 0) tick('detect', i / props.length); return { ...look(p.q), n: p.n, raw: p.q } }).sort((a, b) => b.top[0].s - a.top[0].s);
  // A weak match must also look printed and be about the size of the other cards, or blank table and pocket areas slip in.
  const real = c => { if (c.top[0].s >= .78) return true; if (detail(S.warp(c.q, PW, PH)) < .045) return false; const strong = found.filter(f => f.top[0].s >= .78).map(f => dims(f.q)[1]).sort((a, b) => a - b), m = strong[strong.length >> 1], h = dims(c.q)[1]; return !m || (h > m * .75 && h < m * 1.33) };
  const accept = c => { if (!real(c)) return false; found.push(c); tick('found', found.length); return true };
  for (const c of scored) {
    if (c.top[0].s < .42) break;
    if (clash(c.q, found)) continue;
    refine(c); if (c.top[0].s >= T.ACCEPT && !clash(c.q, found)) accept(c);
  }
  const local = (q, span, scales) => { // coarse search around a guess
    let best = null; const [w, h] = dims(q);
    for (const s of scales) for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) { const p = affine(q, i * .035 * w, j * .035 * h, s, s, 0), r = search(ix, emb(p), 12); if (!best || r[0].s > best.top[0].s) best = { q: p, top: r } }
    return best;
  };
  const inFrame = q => q.every(p => p[0] > -W * .02 && p[0] < W * 1.02 && p[1] > -H * .02 && p[1] < H * 1.02);
  if (!opt.quads) {
    // no usable outlines: try common layouts (single card, 4, 9 and 12 pocket pages)
    if (!found.length) for (const [r, c] of [[1, 1], [3, 3], [2, 2], [4, 3], [3, 4]]) {
      for (let y = 0; y < r; y++) for (let x = 0; x < c; x++) { const ch = Math.min(H / r, W / c / RATIO) * .94, cw = ch * RATIO, cx = (x + .5) * W / c, cy = (y + .5) * H / r, b = local([[cx - cw / 2, cy - ch / 2], [cx + cw / 2, cy - ch / 2], [cx + cw / 2, cy + ch / 2], [cx - cw / 2, cy + ch / 2]], 1, [1, .93, .86]); if (b.top[0].s > .42 && !clash(b.q, found)) { refine(b); if (b.top[0].s >= T.ACCEPT) accept(b) } }
      if (found.length) break;
    }
    // neighbours: cards on a page or table row sit at regular offsets from ones already found
    const tried = [];
    for (let i = 0; i < found.length && i < 40; i++) {
      const a = found[i], [w, h] = dims(a.q), ux = [(a.q[1][0] - a.q[0][0]) / w, (a.q[1][1] - a.q[0][1]) / w], uy = [(a.q[3][0] - a.q[0][0]) / h, (a.q[3][1] - a.q[0][1]) / h], c = center(a.q);
      const gaps = { x: [], y: [] };
      for (const o of found) if (o !== a) { const d = center(o.q), vx = (d[0] - c[0]) * ux[0] + (d[1] - c[1]) * ux[1], vy = (d[0] - c[0]) * uy[0] + (d[1] - c[1]) * uy[1]; if (Math.abs(vy) < h * .25 && Math.abs(vx) < w * 1.7) gaps.x.push(Math.abs(vx)); if (Math.abs(vx) < w * .25 && Math.abs(vy) < h * 1.7) gaps.y.push(Math.abs(vy)) }
      const all = k => { const v = found.flatMap(o => o['g' + k] || []); return v.length ? v.sort((p, q) => p - q)[v.length >> 1] : null };
      a.gx = gaps.x.map(v => v / w); a.gy = gaps.y.map(v => v / h);
      for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const g = sx ? all('x') : all('y'), steps = g ? [g] : [1.05, 1.13];
        for (const k of steps) {
          const dx = sx * k * w, dy = sy * k * h, p = a.q.map(v => [v[0] + ux[0] * dx + uy[0] * dy, v[1] + ux[1] * dx + uy[1] * dy]), pc = center(p);
          if (!inFrame(p) || clash(p, found) || tried.some(t => dist(t, pc) < w * .05)) continue;
          tried.push(pc); const b = local(p, 2, [1, .96]); if (b.top[0].s < .40) continue;
          refine(b); if (b.top[0].s >= T.ACCEPT && inFrame(b.q) && !clash(b.q, found) && accept(b)) break
        }
      }
    }
    // card-shaped regions of the right size that match nothing are kept for manual review
    const sizes = found.map(f => dims(f.q)[1]).sort((a, b) => a - b), med = sizes[sizes.length >> 1];
    for (const p of props) {
      if (p.n < 3 || clash(p.q, found, .15) || clash(p.q, shapes, .15)) continue; const [w, h] = dims(p.q);
      if (Math.abs(w / h - RATIO) > .07 || (med ? h < med * .88 || h > med * 1.12 : area(p.q) < W * H * .03)) continue;
      // empty pockets and wood grain are flat; printed cards are not
      if (detail(S.warp(p.q, PW, PH)) < .045) continue;
      shapes.push(scored.find(s => s.raw === p.q));
    }
  } else for (const c of scored) if (!found.includes(c) && !clash(c.q, found)) { // hand-drawn box: snap to the card it roughly covers
    const b = local(c.raw, 4, [1.06, .97, .88, .8]); if (b.top[0].s > .42) { refine(b); if (b.top[0].s >= T.ACCEPT && accept(b)) continue }
    shapes.push({ ...c, q: c.raw });
  }
  const cards = [...found, ...shapes].map(c => {
    const top = c.top.slice(0, 16).map(x => ({ id: ix.ids[x.i], s: +x.s.toFixed(3) }));
    return { quad: c.q.map(p => p.map(v => +v.toFixed(1))), top, sim: top[0].s, matched: found.includes(c) };
  });
  // reading order
  const hh = cards.length ? cards.map(c => dims(c.quad)[1]).sort((a, b) => a - b)[cards.length >> 1] : 1;
  cards.sort((a, b) => { const p = center(a.quad), q = center(b.quad); return Math.abs(p[1] - q[1]) > hh * .5 ? p[1] - q[1] : p[0] - q[0] });
  S.free(); rgba.delete();
  return { cards, ms: Date.now() - t0, proposals: props.length, evals };
}

// Same artwork, different printing: compare only the pixels where the reference images disagree.
function compareRefs(cv, crop, refs) { // all RGBA 245x342
  const N = 245 * 342, lum = d => { const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = .299 * d[i * 4] + .587 * d[i * 4 + 1] + .114 * d[i * 4 + 2]; return o };
  const hp = a => { const m = new cv.Mat(342, 245, cv.CV_32FC1), b = new cv.Mat(), v = new cv.Mat(); m.data32F.set(a); cv.GaussianBlur(m, m, new cv.Size(0, 0), .8); cv.GaussianBlur(m, b, new cv.Size(0, 0), 9); const o = new Float32Array(N); let s = 0; for (let i = 0; i < N; i++) { o[i] = m.data32F[i] - b.data32F[i]; s += o[i] * o[i] } s = Math.sqrt(s / N) || 1; for (let i = 0; i < N; i++) o[i] = Math.max(-3, Math.min(3, o[i] / s)); m.delete(); b.delete(); v.delete(); return o };
  const c = hp(lum(crop)), R = refs.map(r => r && hp(lum(r))), ok = R.filter(Boolean); if (ok.length < 2) return refs.map(() => null);
  const w = new Float32Array(N); for (let i = 0; i < N; i++) { let m = 0, v = 0; for (const r of ok) m += r[i]; m /= ok.length; for (const r of ok) v += (r[i] - m) ** 2; w[i] = v / ok.length }
  return R.map(r => {
    if (!r) return null; let best = -9;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { let xy = 0, xx = 0, yy = 0; for (let y = 6; y < 336; y += 1 + (dx & 1 ? 0 : 0)) for (let x = 6; x < 239; x++) { const i = y * 245 + x, k = w[i]; if (k < .05) continue; const a = c[i + dy * 245 + dx], b = r[i]; xy += k * a * b; xx += k * a * a; yy += k * b * b } const v = xy / Math.sqrt(xx * yy || 1); if (v > best) best = v }
    return +best.toFixed(4);
  });
}
/** Match on the picture window alone. A reverse holo shines everywhere else, so its picture still compares cleanly. */
function artMatch(cv, crop, refs) {
  const W = 245, H = 342, N = W * H, lum = d => { const m = new cv.Mat(H, W, cv.CV_32FC1), b = new cv.Mat(); for (let i = 0; i < N; i++) m.data32F[i] = .299 * d[i * 4] + .587 * d[i * 4 + 1] + .114 * d[i * 4 + 2]; cv.GaussianBlur(m, m, new cv.Size(0, 0), 1.4); cv.GaussianBlur(m, b, new cv.Size(0, 0), 12); const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = m.data32F[i] - b.data32F[i]; m.delete(); b.delete(); return o };
  const c = lum(crop);
  return refs.map(d => { if (!d) return null; const r = lum(d); let best = -1;
    for (let dy = -8; dy <= 8; dy += 2) for (let dx = -8; dx <= 8; dx += 2) { let xy = 0, xx = 0, yy = 0; for (let y = 42; y < 172; y += 2) for (let x = 24; x < 221; x += 2) { const a = c[(y + dy) * W + x + dx], b = r[y * W + x]; xy += a * b; xx += a * a; yy += b * b } const v = xy / Math.sqrt(xx * yy || 1); if (v > best) best = v }
    return +best.toFixed(3) });
}
/** How much rainbow colour the photo adds to the picture and to the rest of the card, compared with the flat reference.
    White glare changes brightness, not colour, so it counts for little. */
function foilness(crop, ref) {
  const W = 245, box = (d, x, y) => { let r = 0, g = 0, b = 0; for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) { const o = ((y + j) * W + x + i) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2] } return [r / 36, g / 36, b / 36] };
  const zone = keep => { const A = [], B = []; for (let y = 18; y < 320; y += 6) for (let x = 15; x < 225; x += 6) if (keep(x, y)) { A.push(box(crop, x, y)); B.push(box(ref, x, y)) }
    const n = A.length; let out = 0, light = 0; for (const a of A) light += (a[0] + a[1] + a[2]) / 3 / n;
    for (const f of [p => p[0] - p[1], p => p[2] - p[1]]) { const u = B.map(f), v = A.map(f), mu = u.reduce((s, k) => s + k, 0) / n, mv = v.reduce((s, k) => s + k, 0) / n; let c = 0, q = 0; for (let i = 0; i < n; i++) { c += (u[i] - mu) * (v[i] - mv); q += (u[i] - mu) ** 2 } const k = q ? Math.max(0, c / q) : 0; let e = 0; for (let i = 0; i < n; i++) e += (v[i] - mv - k * (u[i] - mu)) ** 2; out += e / n } return Math.sqrt(out / 2) / (light + 25) };
  const art = (x, y) => y > 44 && y < 166 && x > 26 && x < 214, near = (x, y) => y > 32 && y < 180;
  return { art: +zone(art).toFixed(4), body: +zone((x, y) => !near(x, y)).toFixed(4) };
}

/** Settles which printing a card is. Returns a straightened crop per card, and the footer strip when the number still has to be read. */
async function resolve(cv, img, ix, cards, loadRef, ocr) {
  const rgba = new cv.Mat(img.height, img.width, cv.CV_8UC4); rgba.data.set(img.data); const S = new Sampler(cv, rgba), out = [];
  for (const c of cards) {
    const crop = new Uint8ClampedArray(S.warp(c.quad, 245, 342)); // copies
    if (c.sim < RESCUE) { // foil or glare hid part of the card: try the picture alone against the likeliest cards
      const list = c.top.slice(0, 16), a = artMatch(cv, crop, await Promise.all(list.map(x => loadRef(x.id)))); const by = list.map((x, i) => [x, a[i] ?? -1]).sort((p, q) => q[1] - p[1]);
      c.art = by[0][1]; const rival = by.find(p => p[1] < by[0][1] - .12);
      if (by[0][1] >= ART && (rival || by.length === 1)) { const keep = by.filter(p => p[1] >= by[0][1] - .12).map(p => p[0]); keep.forEach(x => x.s = Math.max(x.s, .80 - (c.top[0].s - x.s) * .5)); keep.sort((p, q) => q.s - p.s); c.top = [...keep, ...c.top.filter(x => !keep.includes(x)).map(x => ({ ...x, s: Math.min(x.s, .6) }))]; c.sim = c.top[0].s; c.matched = true; c.rescued = true }
    }
    const near = c.top.filter(x => x.s > c.top[0].s - .10).slice(0, 8); let sure = near.length === 1 && c.sim >= T.SURE;
    if (near.length > 1) {
      const refs = await Promise.all(near.map(x => loadRef(x.id))), r = compareRefs(cv, crop, refs);
      near.forEach((x, i) => { x.ref = r[i]; x.score = x.s + (r[i] === null ? .15 : r[i]) * REFW });
      const rest = c.top.slice(near.length); near.sort((a, b) => b.score - a.score); c.top = [...near, ...rest];
      c.gap = +(near[0].score - near[1].score).toFixed(3); sure = c.sim >= T.SURE && c.gap > T.MARGIN && near[0].ref !== null;
    } else c.gap = +(c.top[0].s - (c.top[1]?.s ?? 0)).toFixed(3);
    c.sure = sure && c.matched;
    if (c.matched && c.sim >= T.SURE) { const r = await loadRef(c.top[0].id); if (r) { c.foil = foilness(crop, r); c.shiny = c.foil.body > .11 && c.foil.body > c.foil.art * 1.8; if (c.shiny && near.length > 1 && c.gap < .12) c.sure = false } }
    const e = { crop };
    if (!c.sure && ocr) { // bottom strip at reading size
      const q = c.quad, k = .86, l = (a, b) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], strip = [l(q[0], q[3]), l(q[1], q[2]), q[2], q[3]];
      e.footer = { width: ocr.w, height: ocr.h, data: new Uint8ClampedArray(S.warp(strip, ocr.w, ocr.h)) };
    }
    out.push(e);
  }
  S.free(); rgba.delete(); return out;
}
const REFW = .5, RESCUE = .80, ART = .45;
const api = { artMatch, foilness, detail, resolve, loadIndex, analyze, search, embed, features, compareRefs, Sampler, normalize, dims, center, overlap, T, PW, PH };
root.Vision = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
