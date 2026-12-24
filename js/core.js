// Pure logic: no DOM, no network. Everything here is covered by test/core.test.mjs.
export const GRADES = ['Raw', 'PSA 7', 'PSA 8', 'PSA 9', 'PSA 10']
export const MORE_GRADES = ['BGS 9.5', 'BGS 10', 'CGC 9', 'CGC 10', 'SGC 10', 'TAG 10']
export const ALL_GRADES = [...GRADES, ...MORE_GRADES]
export const CONDITIONS = ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged']
const DAY = 86400000
export const usd = n => Number.isFinite(n) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 }).format(n) : '—'
export const money = (n, cur) => Number.isFinite(n) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(n) : '—'
export const pct = n => Number.isFinite(n) ? (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1) + '%' : '—'
export const esc = s => String(s ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]))
export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
export const sum = a => a.reduce((s, x) => s + x, 0)
export function median(v) { const a = v.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : null }
export const localDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

// ---------- marketplace prices
const SUBNAME = { N: 'Normal', H: 'Holofoil', R: 'Reverse Holofoil', '1N': '1st Edition', '1H': '1st Edition Holofoil', UN: 'Unlimited', UH: 'Unlimited Holofoil' }
export const subName = c => SUBNAME[c] || c
/** Picks the TCGplayer price line for a finish. Returns null instead of borrowing another finish's price. */
export function pickSub(label, avail, shared = false) {
  const first = label.includes('1st Edition'), type = label.startsWith('Reverse') ? 'R' : label.startsWith('Holo') ? 'H' : 'N'
  const order = type === 'R' ? ['R'] : type === 'H' ? (first ? ['1H'] : label.includes('Unlimited') ? ['UH', 'H'] : ['H', 'UH']) : (first ? ['1N'] : label.includes('Unlimited') ? ['UN', 'N'] : ['N', 'UN'])
  const hit = order.find(k => avail[k]); if (hit) return { code: hit, exact: true }
  const keys = Object.keys(avail)
  return !shared && keys.length === 1 && !first && !keys[0].startsWith('1') ? { code: keys[0], exact: false } : null
}
/** card.variants: [{label,tcg,cm}], prices: {tcg,cm,fx} as published by scripts/sync-prices.mjs */
export function marketFor(card, vi, prices) {
  const v = card.variants[vi], out = { points: [], exact: true }
  if (!v || !prices) return out
  const t = v.tcg && prices.tcg?.p[v.tcg]
  if (t) {
    const pick = pickSub(v.label, t, card.variants.some((o, i) => i !== vi && o.tcg === v.tcg))
    if (pick) {
      const [m, low, mid, d7, d30, lo30, hi30] = t[pick.code]; out.exact = pick.exact; out.key = v.tcg + pick.code; out.printing = subName(pick.code)
      if (m) out.points.push({ source: 'TCGplayer', kind: 'Market price', cls: 'C', usd: m / 100, original: m / 100, currency: 'USD', updated: prices.tcg.updated, finish: subName(pick.code), low: low ? low / 100 : null, mid: mid ? mid / 100 : null, url: 'https://www.tcgplayer.com/product/' + v.tcg })
      else if (low) out.asking = { source: 'TCGplayer', kind: 'Lowest asking price', cls: 'E', usd: low / 100, updated: prices.tcg.updated, url: 'https://www.tcgplayer.com/product/' + v.tcg }
      if (m) Object.assign(out, { d7: d7 ?? null, d30: d30 ?? null, lo30: lo30 ? lo30 / 100 : null, hi30: hi30 ? hi30 / 100 : null })
    }
  }
  const c = v.cm && prices.cm?.p[v.cm], twins = card.variants.filter((o, i) => i !== vi && o.cm === v.cm)
  // Cardmarket lists reverse holos on the same product, in separate columns. Other shared finishes cannot be told apart.
  const isRev = v.label.startsWith('Reverse'), blurred = twins.some(o => o.label.startsWith('Reverse') === isRev)
  if (c && !blurred && prices.fx?.usd) {
    const o = isRev && (twins.length || !c[0]) ? 5 : 0, [trend, a1, a7, a30, low] = c.slice(o, o + 5), val = trend || a30
    if (val) out.points.push({ source: 'Cardmarket', kind: trend ? 'Price trend' : '30-day sales average', cls: trend ? 'C' : 'B', usd: val / 100 * prices.fx.usd, original: val / 100, currency: 'EUR', updated: prices.cm.updated, finish: isRev ? 'Reverse holo' : 'Standard', low: low ? low / 100 * prices.fx.usd : null, avg1: a1 ? a1 / 100 * prices.fx.usd : null, avg7: a7 ? a7 / 100 * prices.fx.usd : null, avg30: a30 ? a30 / 100 * prices.fx.usd : null, fxDay: prices.fx.day, url: 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=' + v.cm })
  }
  return out
}

// ---------- recorded sales
/** Flags abnormal prices on a log scale. A price level shared by other recent sales is a market move, not an outlier. */
export function flagOutliers(sales) {
  if (sales.length < 5) return sales.map(s => ({ ...s, flag: null }))
  const L = sales.map(s => Math.log(s.price)), m = median(L), mad = Math.max(median(L.map(x => Math.abs(x - m))) * 1.4826, .08)
  return sales.map((s, i) => {
    const z = Math.abs(L[i] - m) / mad, peers = L.filter((x, j) => j !== i && Math.abs(x - L[i]) < .25).length
    return { ...s, flag: z > 3.5 && Math.abs(L[i] - m) > .4 && peers < 2 ? `${Math.round(Math.abs(Math.exp(L[i] - m) - 1) * 100)}% ${L[i] > m ? 'above' : 'below'} the median of recorded sales` : null }
  })
}
export function weightedMedian(rows) { // [value, weight]
  const a = rows.filter(r => r[1] > 0).sort((x, y) => x[0] - y[0]), half = sum(a.map(r => r[1])) / 2; let c = 0
  for (let i = 0; i < a.length; i++) { c += a[i][1]; if (Math.abs(c - half) < 1e-9 && a[i + 1]) return (a[i][0] + a[i + 1][0]) / 2; if (c > half) return a[i][0] } return null
}
const BUCKETS = [[30, .5], [90, .3], [180, .2]]
/** Weighted median of recorded sales. Each period's weight is spread over its sales and reduced when it holds only one or two. */
export function valueFromSales(sales, now = Date.now()) {
  const all = flagOutliers((sales || []).filter(s => s.price > 0 && Date.parse(s.date) <= now + DAY)).map(s => ({ ...s, age: (now - Date.parse(s.date)) / DAY }))
  const kept = all.filter(s => !s.flag), buckets = BUCKETS.map(([to, w], i) => ({ w, s: kept.filter(x => x.age <= to && (i === 0 || x.age > BUCKETS[i - 1][0])) }))
  let rows = buckets.flatMap(b => b.s.map(x => [x.price, b.w * (b.s.length / (b.s.length + 1)) / b.s.length])), window = 180
  if (rows.length < 3) { const wide = kept.filter(x => x.age <= 365); if (wide.length > rows.length) { window = 365; rows = wide.map(x => [x.price, 2 ** (-x.age / 90)]) } }
  const last = [...all].sort((a, b) => b.date.localeCompare(a.date))[0] || null
  return { value: weightedMedian(rows), used: rows.length, window, last, all, excluded: all.filter(s => s.flag), stale: !rows.length && all.length > 0 }
}
export function salesStats(sales, now = Date.now()) {
  const s = flagOutliers(sales || []).filter(x => !x.flag).map(x => ({ ...x, age: (now - Date.parse(x.date)) / DAY })).filter(x => x.age >= 0), avg = n => { const w = s.filter(x => x.age <= n); return w.length ? sum(w.map(x => x.price)) / w.length : null }
  const p = s.map(x => x.price), span = s.length > 1 ? Math.max(...s.map(x => x.age)) - Math.min(...s.map(x => x.age)) : null
  return { avg7: avg(7), avg30: avg(30), avg90: avg(90), avg365: avg(365), median: median(p), high: p.length ? Math.max(...p) : null, low: p.length ? Math.min(...p) : null, count: s.length, perMonth: span ? (s.length - 1) / span * 30 : null }
}

// ---------- CardRank Market Value
export const LEVELS = ['Insufficient data', 'Low', 'Moderate', 'High', 'Very high']
export function valuation(item, grade, card, prices, now = Date.now()) {
  const s = valueFromSales(item?.sales?.[grade], now), why = []
  const none = { value: null, basis: null, level: 0, why: [], sales: s, points: [] }
  if (grade !== 'Raw') {
    const v = card?.variants?.[item?.v], feed = v?.tcg ? prices?.graded?.[v.tcg] : null, f = feed?.grades?.[grade]
    if (f && s.used < 3) {
      const shared = card.variants.some((o, i) => i !== item.v && o.tcg === v.tcg), age = (now - (feed.seen || feed.at)) / DAY; let level = f.count >= 20 && f.days && f.days <= 30 ? 3 : f.count >= 5 && f.days && f.days <= 90 ? 2 : 1
      why.push(`Average of sold listings on eBay and Fanatics Collect, ${f.count} tracked in total`, f.days ? `Based on the last ${f.days} days of sales` : 'Based on all tracked sales, which may be old')
      // A higher grade should not sell for less. When it seems to, a few odd sales are behind one of the prices.
      const [co, no] = grade.split(' '), odd = Object.entries(feed.grades).find(([k, x]) => { const [c, n] = k.split(' '); return c === co && (+n < +no ? x.price > f.price * 1.1 : +n > +no && x.price * 1.1 < f.price) })
      if (odd) { level = 1; why.push(`${odd[0]} shows ${usd(odd[1].price)}, which does not fit with this price, so check recent sales`) }
      if (shared) { level = 1; why.push('These sales are not split by finish, so check yours before relying on it') }
      if (age > 14) { level = 1; why.push(`Checked ${Math.round(age)} days ago`) }
      if (s.value) why.push(`Your ${s.used} recorded sale${s.used > 1 ? 's' : ''} give ${usd(s.value)}. Three or more would be used instead`)
      return { ...none, value: f.price, basis: 'Pokémon Price Tracker', cls: 'B', level, why, sold: { ...f, seen: feed.seen || feed.at }, soldRange: f.low && f.high ? [f.low, f.high] : null }
    }
    if (!s.value) return { ...none, why: [s.stale ? 'Recorded sales are more than a year old' : 'No recorded sales for this grade'] }
    why.push(`${s.used} sale${s.used > 1 ? 's' : ''} you recorded`); if (s.window === 365) why.push('Few recent sales, so the window is 12 months')
    return { ...none, value: s.value, basis: 'Your recorded sales', cls: 'F', level: s.used >= 8 && s.window === 180 ? 3 : s.used >= 3 ? 2 : 1, why, range: rangeOf(s) }
  }
  const m = card ? marketFor(card, item.v, prices) : { points: [] }, tcg = m.points.find(p => p.source === 'TCGplayer'), cm = m.points.find(p => p.source === 'Cardmarket'), lead = tcg || cm
  if (!lead && !s.value) return { ...none, asking: m.asking, points: [], why: [m.asking ? 'Only asking prices exist, and those are not used as a value' : 'No marketplace price for this exact finish'] }
  if (s.value && (s.used >= 3 || !lead)) {
    why.push(`${s.used} verified sale${s.used > 1 ? 's' : ''} you recorded`); let level = s.used >= 8 ? 3 : s.used >= 3 ? 2 : 1
    if (lead) { const gap = Math.abs(Math.log(s.value / lead.usd)); if (gap < .18) { level++; why.push(`Within ${Math.round((Math.exp(gap) - 1) * 100)}% of ${lead.source}`) } else why.push(`${lead.source} differs by ${Math.round((Math.exp(gap) - 1) * 100)}%`) }
    return { ...none, ...m, value: s.value, basis: 'Your recorded sales', cls: 'F', level: Math.min(4, level), why, range: rangeOf(s) }
  }
  // A market price can go stale when nothing sells. Compare it with what sellers ask today.
  if (tcg?.low && tcg.low > tcg.usd * 4 && !(cm && Math.abs(Math.log(cm.usd / tcg.usd)) < .4)) {
    if (cm) return { ...valuation(item, grade, card, { ...prices, tcg: undefined }, now), points: m.points, why: [`Uses Cardmarket, because TCGplayer's ${usd(tcg.usd)} looks out of date: the cheapest copy asks ${usd(tcg.low)}`, 'Only one usable marketplace'], level: 1 }
    return { ...none, ...m, why: [`TCGplayer lists ${usd(tcg.usd)}, but the cheapest copy for sale asks ${usd(tcg.low)}, so that price looks out of date`] }
  }
  let level = 2; const age = (now - Date.parse(lead.updated)) / DAY
  why.push(`${lead.source} ${lead.kind.toLowerCase()}${lead.currency === 'EUR' ? ', converted from euros' : ''}`)
  if (tcg && cm) { const g = Math.abs(Math.log(tcg.usd / cm.usd)), d = Math.round((Math.exp(g) - 1) * 100); if (g < .26) { level++; why.push(`Cardmarket agrees within ${d}%`) } else if (g > .7) { level--; why.push(`Cardmarket differs by ${d}%`) } else why.push(`Cardmarket differs by ${d}%`) } else { level--; why.push('Only one marketplace has a price') }
  if (m.lo30 && m.hi30 && m.hi30 / m.lo30 > 1.5) { level--; why.push('Price moved a lot in the last 30 days') }
  if (tcg?.low > tcg?.usd * 1.6) { level = Math.min(level, 2) - 1; why.push(`The cheapest copy for sale asks ${usd(tcg.low)}, so this may be low`) }
  if (tcg?.mid && tcg.usd > tcg.mid * 3) { level = Math.min(level, 2) - 1; why.push(`Most sellers ask far less (${usd(tcg.mid)})`) }
  if (!m.exact) { level--; why.push('The listing does not name this exact finish') }
  if (age > 4) { level--; why.push(`Prices are ${Math.round(age)} days old`) }
  const cond = item.condition && item.condition !== 'Near Mint', worn = cond && m.exact ? prices.conditions?.[card.variants[item.v]?.tcg] : null, wp = worn?.c?.[m.printing]?.[item.condition]
  if (wp && wp <= lead.usd * 1.1) return { ...none, ...m, value: wp, basis: 'Pokémon Price Tracker', cls: 'C', level: tcg ? Math.max(1, Math.min(level, 2)) : 1, why: [`TCGplayer price for ${item.condition} copies of this finish`, `Near mint is ${usd(lead.usd)}`, ...(tcg ? [] : ['TCGplayer has no near mint price to compare'])], worn: true, range: null }
  if (cond) { level = Math.min(level, 1); why.push(`This is the near mint price. No ${item.condition} price was found for this finish, so it may be too high`) }
  const ends = [m.lo30, m.hi30, lead.usd, tcg && cm ? cm.usd : null].filter(Number.isFinite)
  return { ...none, ...m, value: lead.usd, basis: lead.source, cls: lead.cls, level: Math.max(1, Math.min(4, level)), why, stale: age > 4, range: ends.length > 1 ? [Math.min(...ends), Math.max(...ends)] : null }
}
function rangeOf(s) { const p = s.all.filter(x => !x.flag && x.age <= s.window).map(x => x.price); return p.length > 2 ? [Math.min(...p), Math.max(...p)] : null }

// ---------- grading
export const FEES0 = { grading: 25, shipTo: 5, shipBack: 5, insurance: 0, other: 0, sellPct: 13.25, sellFlat: .4 }
export function gradingRow(price, raw, cost, f) {
  if (!Number.isFinite(price)) return null
  const rate = 1 - f.sellPct / 100, grade = f.grading + f.shipTo + f.shipBack + f.insurance + f.other, selling = price * f.sellPct / 100 + f.sellFlat, net = price - selling - grade
  const rawNet = Number.isFinite(raw) ? raw * rate - f.sellFlat : null
  return { gross: price, grade, selling, net, profit: Number.isFinite(cost) ? net - cost : null, vsRaw: rawNet === null ? null : net - rawNet, roi: Number.isFinite(cost) && cost + grade > 0 ? (net - cost) / (cost + grade) * 100 : null }
}
export function breakEven(raw, f) { const rate = 1 - f.sellPct / 100, grade = f.grading + f.shipTo + f.shipBack + f.insurance + f.other; return Number.isFinite(raw) && rate > 0 ? Math.ceil((raw + grade / rate) * 100 - 1e-6) / 100 : null }
export function expected(probs, rows) { // probs in %, aligned to rows; null unless they total 100 and every used grade has a price
  if (Math.abs(sum(probs) - 100) > .01) return { error: `Chances add up to ${+sum(probs).toFixed(1)}%. They need to total 100%.` }
  if (probs.some((p, i) => p > 0 && !rows[i])) return { error: 'Every grade with a chance above 0% needs a price.' }
  return { net: sum(probs.map((p, i) => p ? p / 100 * rows[i].net : 0)), vsRaw: rows.some((r, i) => probs[i] && r.vsRaw === null) ? null : sum(probs.map((p, i) => p ? p / 100 * rows[i].vsRaw : 0)) }
}

// ---------- links
export function ebaySold(card, item, grade) {
  const l = card.variants?.[item.v]?.label || '', words = [card.name, card.set, card.number, l.startsWith('Reverse') ? 'reverse holo' : '', l.includes('1st Edition') ? '1st edition' : '', grade === 'Raw' ? '-PSA -BGS -CGC -SGC -graded -slab' : `"${grade}"`, '-lot -proxy -custom -digital'].filter(Boolean).join(' ')
  return 'https://www.ebay.com/sch/i.html?' + new URLSearchParams({ _nkw: words, LH_Sold: '1', LH_Complete: '1', _sop: '13' })
}
const HOSTS = ['ebay.com', 'tcgplayer.com', 'cardmarket.com', 'goldin.co', 'ha.com', 'fanaticscollect.com', 'myslabs.com', 'psacard.com', 'pristineauction.com']
export function saleLink(url) {
  try { const u = new URL(url), h = u.hostname.replace(/^www\./, ''); if (u.protocol !== 'https:' || u.username || !HOSTS.some(x => h === x || h.endsWith('.' + x))) return null
    if (h.endsWith('ebay.com')) return /^\/itm\/(?:[^/]+\/)?\d{9,15}\/?$/.test(u.pathname) ? u.origin + u.pathname.replace(/\/$/, '') : null
    return u.pathname.length > 1 ? u.origin + u.pathname + (h === 'psacard.com' ? u.search : '') : null } catch { return null }
}
export const saleKey = s => { const id = (s.url || '').match(/\/itm\/(?:[^/]+\/)?(\d{9,15})/); return id ? 'ebay' + id[1] : s.url || s.date + '|' + s.price }

// ---------- number reading
/** Finds a printed collector number such as 58/102, TG05/TG30 or SWSH123 in noisy OCR text. */
export function readNumber(text, cands) { // cands: [{id, number, total}]
  const t = String(text).toUpperCase().replace(/[|\\]/g, '/').replace(/[^A-Z0-9/\s]/g, ' '), clean = s => String(s).toUpperCase().replace(/^([A-Z]*)0+(?=\d)/, '$1')
  const pairs = [...t.matchAll(/([A-Z]{0,4}\d{1,3}[A-Z]?)\s*\/\s*([A-Z]{0,3}\d{1,3})/g)].map(m => [clean(m[1]), clean(m[2])])
  let hit = cands.filter(c => pairs.some(([a, b]) => a === clean(c.number) && (+b.replace(/\D/g, '') === +c.total || b.startsWith('TG') || b.startsWith('GG') || b.startsWith('SV'))))
  if (!hit.length) hit = cands.filter(c => pairs.some(([, b]) => +b === +c.total && cands.filter(o => o.total === c.total).length === 1))
  if (!hit.length) hit = cands.filter(c => /^[A-Z]{2,}\d+$/i.test(c.number) && t.replace(/\s/g, '').includes(String(c.number).toUpperCase()))
  return hit.length === 1 ? hit[0].id : null
}

// ---------- collection, backup and migration
export const uid = () => globalThis.crypto?.randomUUID?.() || 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2)
const num = (v, lo, hi, d = null) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return v !== null && v !== undefined && Number.isFinite(n) && n >= lo && n <= hi ? n : d }
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '', isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d))
export function cleanSale(s) { const price = num(s?.price, .01, 1e8), url = saleLink(s?.url); return price && isDay(s?.date) ? { id: str(s.id, 60) || uid(), price, date: s.date, url: url || '', note: str(s.note, 200), added: num(s.added, 0, 1e14, 0) } : null }
export function cleanItem(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !/^[\w.\-!?%' ]{2,40}$/.test(x.id)) return null
  const sales = {}; for (const g of ALL_GRADES) { const l = (Array.isArray(x.sales?.[g]) ? x.sales[g] : []).map(cleanSale).filter(Boolean); if (l.length) sales[g] = l }
  return { uid: str(x.uid, 60) || uid(), id: x.id, v: num(x.v, 0, 60, 0), legacy: x.legacy ? { name: str(x.legacy.name, 120), set: str(x.legacy.set, 120), number: str(x.legacy.number, 30), variant: str(x.legacy.variant, 80), extra: str(x.legacy.extra, 120) } : undefined, qty: Math.round(num(x.qty, 1, 9999, 1)), binder: str(x.binder, 45).trim() || 'Main', condition: CONDITIONS.includes(x.condition) ? x.condition : 'Near Mint', cost: num(x.cost, 0, 1e8), acquired: isDay(x.acquired) ? x.acquired : '', target: num(x.target, .01, 1e8), note: str(x.note, 1000), fav: !!x.fav, watch: !!x.watch, scans: Array.isArray(x.scans) ? x.scans.filter(n => Number.isFinite(n)).slice(0, 200) : [], sales, created: num(x.created, 0, 1e14, Date.now()) }
}
const OLD = { 'Standard': 'Normal', 'Holo': 'Holo', 'Reverse holo': 'Reverse holo', 'First edition': 'Normal · 1st Edition', 'First edition holo': 'Holo · 1st Edition', 'Shadowless': 'Shadowless', 'Unlimited': 'Unlimited', 'Promo / stamped': 'stamp' }
/** Converts version 1 entries (saved by the first CardRank) without losing the original text. */
export function migrateV1(list, find) {
  return (Array.isArray(list) ? list : []).map(o => {
    const card = find(o?.id), want = OLD[o?.variant]; let v = 0
    if (card && want) { const i = card.variants.findIndex(x => x.label === want), j = card.variants.findIndex(x => x.label.startsWith(want) || x.label.includes(want)); v = i >= 0 ? i : j >= 0 ? j : 0 }
    return cleanItem({ ...o, v, note: o?.extra || '', legacy: { name: o?.name, set: o?.set, number: o?.number, variant: o?.variant, extra: o?.extra } })
  }).filter(Boolean)
}
export const sameCard = (a, b) => a.id === b.id && a.v === b.v && a.condition === b.condition && a.binder === b.binder
/** Adds items, raising the quantity when the same card is already in that binder. */
export function addItems(items, add) {
  const out = [...items]; for (const n of add) { const i = out.findIndex(x => sameCard(x, n)); if (i >= 0) out[i] = { ...out[i], qty: Math.min(9999, out[i].qty + n.qty), scans: [...new Set([...out[i].scans, ...n.scans])] }; else out.unshift(n) } return out
}
/** Restores a backup. Entries already present (same uid) are merged, never doubled. */
export function mergeBackup(items, data) {
  if (!data || data.app !== 'cardrank' || !Array.isArray(data.items)) throw Error('This file is not a CardRank backup.')
  if (data.items.length > 50000) throw Error('This backup is too large.')
  const by = new Map(items.map(x => [x.uid, x])); let added = 0, merged = 0, skipped = 0
  for (const r of data.items) { const x = cleanItem(r); if (!x) { skipped++; continue }
    const old = by.get(x.uid); if (!old) { by.set(x.uid, x); added++; continue }
    const sales = { ...old.sales }; for (const [g, l] of Object.entries(x.sales)) { const have = new Set((sales[g] || []).map(saleKey)); sales[g] = [...(sales[g] || []), ...l.filter(s => !have.has(saleKey(s)))] }
    by.set(x.uid, { ...old, sales }); merged++ }
  return { items: [...by.values()], added, merged, skipped }
}
const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
export const csv = rows => rows.map(r => r.map(cell).join(',')).join('\r\n')
