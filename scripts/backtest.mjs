// Which estimator best predicts a card's TCGplayer market price 7 and 30 days later?
// usage: node scripts/backtest.mjs <data-dir>. Uses published market prices, not individual sales, so it
// validates the raw-card estimate only. It says nothing about graded values or prices on other marketplaces.
import { readFileSync, readdirSync } from 'node:fs'
const dir = process.argv[2], DAY = 864e5, med = a => { a = [...a].sort((x, y) => x - y); return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 }, mean = a => a.reduce((x, y) => x + y, 0) / a.length
const win = (p, t, a, b) => p.filter(x => (t - x[0]) / DAY >= a && (t - x[0]) / DAY <= b).map(x => x[1])
const E = {
  'latest price': (p, t) => p.at(-1)[1], '7-day median': (p, t) => med(win(p, t, 0, 6)), '30-day mean': (p, t) => mean(win(p, t, 0, 30)), '30-day median': (p, t) => med(win(p, t, 0, 30)),
  'decay, 7-day half-life': (p, t) => { let s = 0, w = 0; for (const [d, v] of p) { const k = 2 ** (-(t - d) / DAY / 7); s += k * v; w += k } return s / w },
  '50/30/20 by period': (p, t) => { const b = [win(p, t, 0, 30), win(p, t, 31, 90), win(p, t, 91, 180)], w = [.5, .3, .2]; let s = 0, n = 0; b.forEach((x, i) => { if (x.length) { s += w[i] * mean(x); n += w[i] } }); return s / n },
  'latest, unless >25% off the 7-day median': (p, t) => { const m = med(win(p, t, 0, 6)), l = p.at(-1)[1]; return Math.abs(Math.log(l / m)) > Math.log(1.25) ? m : l } }
const err = Object.fromEntries(Object.keys(E).map(k => [k, { 7: [], 30: [] }])); let n = 0
for (const f of readdirSync(dir + '/history')) {
  const h = JSON.parse(readFileSync(dir + '/history/' + f)), T = h.d.map(Date.parse), end = T.at(-1)
  for (const s of Object.values(h.s)) {
    if (!s.at(-1) || s.at(-1) < 200) continue; const all = T.flatMap((t, i) => s[i] ? [[t, s[i]]] : [])
    for (const gap of [7, 30]) { const cut = end - gap * DAY, p = all.filter(x => x[0] <= cut), y = s.at(-1); if (p.length < 6 || cut - p.at(-1)[0] > 7 * DAY) continue; n++; for (const [k, fn] of Object.entries(E)) { const v = fn(p, p.at(-1)[0]); err[k][gap].push(Math.abs(v / y - 1)) } }
  }
}
const q = (a, p) => { a.sort((x, y) => x - y); return (100 * a[Math.floor(a.length * p)]).toFixed(1) + '%' }
console.log(n, 'forecasts, series worth $2 or more'); console.table(Object.fromEntries(Object.entries(err).map(([k, e]) => [k, { '7d median error': q(e[7], .5), '7d 90th pct': q(e[7], .9), '30d median error': q(e[30], .5), '30d 90th pct': q(e[30], .9) }])))
