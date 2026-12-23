// Daily market snapshot. usage: node scripts/sync-prices.mjs <data-dir> [--backfill]
// Sources: TCGCSV (TCGplayer market prices, once per day by its guidelines), Cardmarket's public
// price guide, and the ECB reference rate. No API keys. Values are marketplace-calculated, not single sales.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const UA = 'CardRank/2.0'
const DAY = 86400000
export const SUB = { 'Normal': 'N', 'Holofoil': 'H', 'Reverse Holofoil': 'R', '1st Edition': '1N', '1st Edition Holofoil': '1H', 'Unlimited': 'UN', 'Unlimited Holofoil': 'UH' }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const cents = n => Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null
const iso = t => new Date(t).toISOString().slice(0, 10)

async function get(url, kind = 'json', tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) })
      if (r.status === 404 || r.status === 403) throw Object.assign(Error(r.status + ' ' + url), { fatal: true })
      if (!r.ok) throw Error(r.status + ' ' + url)
      return kind === 'json' ? await r.json() : kind === 'text' ? await r.text() : Buffer.from(await r.arrayBuffer())
    } catch (e) {
      if (e.fatal || i >= tries - 1) throw e
      await sleep(2000 * 2 ** i)
    }
  }
}

// Keep every day for 35 days, weekly points to 400 days, then roughly monthly.
export function thin(days, now) {
  const keep = []; let last = Infinity
  for (let i = days.length - 1; i >= 0; i--) {
    const t = Date.parse(days[i]), age = (now - t) / DAY, gap = (last - t) / DAY
    if (age <= 35 || gap >= (age <= 400 ? 7 : 28)) { keep.push(i); last = t }
  }
  return keep.reverse()
}

export function addSnapshot(hist, day, rows) { // rows: Map(key -> cents)
  let at = hist.d.indexOf(day)
  if (at < 0) {
    at = hist.d.findIndex(d => d > day); if (at < 0) at = hist.d.length
    hist.d.splice(at, 0, day)
    for (const s of Object.values(hist.s)) s.splice(at, 0, null)
  }
  for (const [k, v] of rows) (hist.s[k] ??= hist.d.map(() => null))[at] = v
}

/** Changes are listed only when the price also fits what sellers ask today, which removes glitches and stale quotes. */
export function movers(hists, tcg) {
  const out = [], sane = new Set(); for (const [id, subs] of Object.entries(tcg)) for (const [c, [m, low, mid]] of Object.entries(subs)) if (m && low && mid && m <= mid * 2 && m >= low * .6) sane.add(id + c)
  for (const h of hists) for (const [k, s] of Object.entries(h.s)) {
    const now = s.at(-1); if (!now || now < 500 || !sane.has(k)) continue
    const end = Date.parse(h.d.at(-1)), row = [k, now]
    for (const span of [7, 30]) {
      // compare medians of small windows so one noisy day cannot create a "mover"
      const pick = (a, b) => h.d.flatMap((d, i) => { const age = (end - Date.parse(d)) / DAY; return s[i] && age >= a && age <= b ? [s[i]] : [] }).sort((x, y) => x - y)
      const cur = pick(0, 2), old = pick(span - 1, span + 2)
      row.push(cur.length && old.length ? Math.round((cur[cur.length >> 1] / old[old.length >> 1] - 1) * 1000) / 10 : null)
    }
    out.push(row)
  }
  const top = (i, dir) => out.filter(r => r[i] !== null && r[i] * dir > 0 && r[i] <= 300).sort((a, b) => dir * (b[i] - a[i])).slice(0, 60)
  return { up7: top(2, 1), down7: top(2, -1), up30: top(3, 1), down30: top(3, -1) }
}

/** 7- and 30-day change (percent) and 30-day low/high for one series, from published history only. */
export function trend(h, s) {
  const end = Date.parse(h.d.at(-1)), at = (a, b) => h.d.flatMap((d, i) => { const g = (end - Date.parse(d)) / DAY; return s[i] && g >= a && g <= b ? [s[i]] : [] }), now = s.at(-1), med = v => v.length ? v.sort((x, y) => x - y)[v.length >> 1] : null
  if (!now) return [null, null, null, null]
  const chg = o => o ? Math.round((now / o - 1) * 1000) / 10 : null, m = at(0, 31)
  return [chg(med(at(6, 9))), chg(med(at(28, 33))), Math.min(...m), Math.max(...m)]
}

async function main() {
  const dir = process.argv[2], backfill = process.argv.includes('--backfill')
  const catalog = JSON.parse(readFileSync(join(dir, 'catalog.json'), 'utf8'))
  const setOf = new Map(), cmIds = new Set()
  for (const c of catalog.cards) for (const [, t, m] of c[5]) { if (t && !setOf.has(t)) setOf.set(t, catalog.sets[c[0]][0]); if (m) cmIds.add(m) }
  mkdirSync(join(dir, 'history'), { recursive: true })
  const hists = new Map()
  for (const id of new Set(setOf.values())) { const f = join(dir, 'history', id + '.json'); hists.set(id, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { d: [], s: {} }) }
  const status = { ran: new Date().toISOString(), sources: {} }
  const prev = existsSync(join(dir, 'prices.json')) ? JSON.parse(readFileSync(join(dir, 'prices.json'), 'utf8')) : {}
  const out = { v: 1, tcg: prev.tcg, cm: prev.cm, fx: prev.fx }

  const record = (day, results) => {
    const bySet = new Map()
    for (const r of results) {
      const set = setOf.get(r.productId), code = SUB[r.subTypeName], v = cents(r.marketPrice)
      if (!set || !code || !v) continue
      if (!bySet.has(set)) bySet.set(set, new Map())
      bySet.get(set).set(r.productId + code, v)
    }
    for (const [s, rows] of bySet) addSnapshot(hists.get(s), day, rows)
  }

  // --- history archives: gaps are filled a few at a time, each archive is downloaded once
  {
    const have = new Set([...hists.values()].flatMap(h => h.d)), now = Date.now(), want = []
    for (let a = 1; a <= 35; a++) want.push(iso(now - a * DAY))
    for (let a = 42; a <= 399; a += 7) want.push(iso(now - a * DAY))
    for (let a = 427; now - a * DAY > Date.parse('2024-02-10'); a += 28) want.push(iso(now - a * DAY))
    const bad = new Set(prev.noArchive || []), errors = []; let ok = 0, tries = 0; const tmp = join(dir, '.tmp')
    for (const day of want) {
      if (have.has(day) || bad.has(day) || tries >= (backfill ? 200 : 14)) continue
      tries++
      try {
        rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true })
        const f = join(tmp, 'a.7z')
        writeFileSync(f, await get(`https://tcgcsv.com/archive/tcgplayer/prices-${day}.ppmd.7z`, 'bin'))
        execFileSync('7z', ['x', '-y', '-o' + tmp, f, `${day}/3/*`], { stdio: 'ignore' })
        const base = join(tmp, day, '3'); let rows = []
        for (const g of readdirSync(base)) { const p = join(base, g, 'prices'); if (existsSync(p)) rows = rows.concat(JSON.parse(readFileSync(p, 'utf8')).results ?? []) }
        record(day, rows); ok++
        if (ok % 10 === 1) console.log('archive', day, rows.length)
      } catch (e) { console.log('archive skipped', day, e.message); if (errors.length < 5) errors.push(day + ': ' + String(e.message).slice(0, 140)); if (e.fatal) bad.add(day) }
      await sleep(1200)
    }
    rmSync(tmp, { recursive: true, force: true })
    status.archives = { added: ok, tried: tries, errors }; out.noArchive = [...bad]
  }

  // --- TCGplayer through TCGCSV
  try {
    const updated = (await get('https://tcgcsv.com/last-updated.txt', 'text')).trim()
    if (out.tcg?.updated !== updated) {
      const groups = (await get('https://tcgcsv.com/tcgplayer/3/groups')).results, p = {}; let rows = [], failed = 0
      for (const g of groups) {
        await sleep(150)
        try { rows = rows.concat((await get(`https://tcgcsv.com/tcgplayer/3/${g.groupId}/prices`)).results ?? []) } catch (e) { failed++; console.log('group failed', g.groupId, e.message) }
      }
      for (const r of rows) {
        const code = SUB[r.subTypeName]; if (!code || !setOf.has(r.productId)) continue
        const v = [cents(r.marketPrice), cents(r.lowPrice), cents(r.midPrice)]
        if (v.some(x => x)) (p[r.productId] ??= {})[code] = v
      }
      const n = Object.keys(p).length
      if (n < 15000 || failed > groups.length / 10) throw Error(`incomplete snapshot: ${n} products, ${failed} failed groups`)
      out.tcg = { updated, p }; record(iso(Date.parse(updated) || Date.now()), rows)
      status.sources.tcgplayer = { ok: true, products: n, groups: groups.length, failed, updated }
    } else status.sources.tcgplayer = { ok: true, unchanged: true, products: Object.keys(out.tcg.p).length, updated }
  } catch (e) { status.sources.tcgplayer = { ok: false, error: e.message, updated: out.tcg?.updated } }

  // --- Cardmarket public price guide
  try {
    const g = await get('https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json')
    if (g.version !== 1) throw Error('unknown version ' + g.version)
    const p = {}
    for (const r of g.priceGuides) if (cmIds.has(r.idProduct)) {
      const v = ['trend', 'avg1', 'avg7', 'avg30', 'low', 'trend-holo', 'avg1-holo', 'avg7-holo', 'avg30-holo', 'low-holo'].map(k => cents(r[k]))
      if (v.some(x => x)) p[r.idProduct] = v
    }
    const n = Object.keys(p).length; if (n < 12000) throw Error('incomplete guide: ' + n)
    out.cm = { updated: g.createdAt, p }; status.sources.cardmarket = { ok: true, products: n, updated: g.createdAt }
  } catch (e) { status.sources.cardmarket = { ok: false, error: e.message, updated: out.cm?.updated } }

  // --- EUR to USD reference rate
  try {
    const x = await get('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', 'text')
    const usd = +x.match(/currency='USD' rate='([\d.]+)'/)?.[1], day = x.match(/time='([\d-]+)'/)?.[1]
    if (!(usd > .5 && usd < 2)) throw Error('bad rate'); out.fx = { usd, day }; status.sources.fx = { ok: true, usd, day }
  } catch (e) { status.sources.fx = { ok: false, error: e.message, day: out.fx?.day } }

  if (!out.tcg && !out.cm) throw Error('No source returned data: ' + JSON.stringify(status))
  let points = 0
  for (const [id, h] of hists) {
    if (!h.d.length) continue
    const keep = thin(h.d, Date.now()), n = { d: keep.map(i => h.d[i]), s: {} }
    for (const [k, s] of Object.entries(h.s)) { const v = keep.map(i => s[i] ?? null); if (v.some(x => x)) { n.s[k] = v; points += v.filter(x => x).length } }
    hists.set(id, n); writeFileSync(join(dir, 'history', id + '.json'), JSON.stringify(n))
  }
  if (out.tcg) for (const [id, subs] of Object.entries(out.tcg.p)) for (const code of Object.keys(subs)) {
    const h = hists.get(setOf.get(+id)), series = h?.s[id + code]; if (subs[code][0] && series) subs[code] = [...subs[code].slice(0, 3), ...trend(h, series)]
  }
  status.historyPoints = points
  status.historyFrom = [...hists.values()].map(h => h.d[0]).filter(Boolean).sort()[0]
  writeFileSync(join(dir, 'prices.json'), JSON.stringify(out))
  writeFileSync(join(dir, 'movers.json'), JSON.stringify({ day: out.tcg?.updated, ...movers([...hists.values()].filter(h => h.d.length), out.tcg?.p || {}) }))
  writeFileSync(join(dir, 'status.json'), JSON.stringify(status, null, 1))
  console.log(JSON.stringify(status, null, 1))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
