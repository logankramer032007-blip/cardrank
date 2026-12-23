// Small SVG line chart. Gaps in the data stay gaps.
import { usd, esc } from './core.js'
const DAY = 86400000
/** series: [{name, color, points:[[ms, value]], dots?:bool, maxGap?:days}] */
export function chart(el, series, days) {
  const end = Math.max(Date.now(), ...series.flatMap(s => s.points.map(p => p[0]))), from = days ? end - days * DAY : -Infinity
  const S = series.map(s => ({ ...s, points: s.points.filter(p => p[0] >= from).sort((a, b) => a[0] - b[0]) })).filter(s => s.points.length)
  if (!S.length || S.every(s => s.points.length < 2 && !s.dots)) { el.innerHTML = '<p class="empty small">No price history in this period.</p>'; return }
  const W = Math.max(280, el.clientWidth || 560), H = 210, L = 8, R = 58, T = 12, B = 24, all = S.flatMap(s => s.points)
  let x0 = days ? from : Math.min(...all.map(p => p[0])), x1 = end, lo = Math.min(...all.map(p => p[1])), hi = Math.max(...all.map(p => p[1])); if (x1 - x0 < DAY) x0 = x1 - DAY
  const pad = (hi - lo || hi * .1 || 1) * .1; lo = Math.max(0, lo - pad); hi += pad
  const step = [1, 2, 2.5, 5, 10].map(k => k * 10 ** Math.floor(Math.log10((hi - lo) / 3))).find(k => (hi - lo) / k <= 4) || (hi - lo) / 3, X = t => L + (t - x0) / (x1 - x0) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B)
  const ticks = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v)
  const span = (x1 - x0) / DAY, f = t => new Date(t).toLocaleDateString('en-US', span > 400 ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' }), nx = W > 480 ? 4 : 3
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(S.map(s => `${s.name}: ${usd(s.points[0][1])} to ${usd(s.points.at(-1)[1])}`).join('. '))}">
  ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="gridline"/><text x="${W - R + 7}" y="${Y(v) + 4}">${usd(v).replace(/\.00$/, '')}</text>`).join('')}
  ${Array.from({ length: nx }, (_, i) => { const t = x0 + (x1 - x0) * i / (nx - 1); return `<text x="${X(t)}" y="${H - 5}" text-anchor="${i === 0 ? 'start' : i === nx - 1 ? 'end' : 'middle'}">${f(t)}</text>` }).join('')}
  ${S.map(s => { let d = '', prev; for (const p of s.points) { d += (!prev || p[0] - prev > (s.maxGap || 32) * DAY ? 'M' : 'L') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1); prev = p[0] } return (s.dots ? '' : `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`) + (s.dots || s.points.length < 3 ? s.points.map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="${s.color}"/>`).join('') : '') }).join('')}
  <g class="cursor" hidden><line y1="${T}" y2="${H - B}" class="gridline strong"/></g></svg><div class="tip" hidden></div>`
  const svg = el.querySelector('svg'), tip = el.querySelector('.tip'), cur = el.querySelector('.cursor'), dates = [...new Set(all.map(p => p[0]))]
  const move = e => { const r = svg.getBoundingClientRect(), t = x0 + ((e.clientX - r.left) * W / r.width - L) / (W - L - R) * (x1 - x0), n = dates.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a), rows = S.map(s => [s, s.points.find(p => p[0] === n)]).filter(x => x[1]); cur.removeAttribute('hidden'); cur.firstElementChild.setAttribute('x1', X(n)); cur.firstElementChild.setAttribute('x2', X(n)); tip.hidden = false; tip.innerHTML = `<b>${new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</b>${rows.map(([s, p]) => `<span><i style="background:${s.color}"></i>${esc(s.name)} ${usd(p[1])}</span>`).join('')}`; tip.style.left = Math.min(Math.max(0, X(n) / W * r.width - 60), r.width - 150) + 'px' }
  svg.onpointermove = svg.onpointerdown = move; svg.onpointerleave = () => { tip.hidden = true; cur.setAttribute('hidden', '') }
}
export const spark = v => { const p = v.filter(Number.isFinite); if (p.length < 2) return ''; const lo = Math.min(...p), hi = Math.max(...p); return `<svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path d="${p.map((x, i) => (i ? 'L' : 'M') + (i / (p.length - 1) * 100).toFixed(1) + ' ' + (25 - (hi > lo ? (x - lo) / (hi - lo) : .5) * 22).toFixed(1)).join('')}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>` }
