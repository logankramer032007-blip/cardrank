// Builds catalog.json from the open-source TCGdex card database (MIT).
// usage: bun scripts/build-catalog.ts <path-to-tcgdex-cards-database> <out-dir>
import { readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2], 'data'), out = process.argv[3]
const SKIP_SERIES = new Set(['tcgp']) // Pokémon TCG Pocket is a digital-only game
const sets: any[] = [], cards: any[] = [], rarities: string[] = [], labels: string[] = []
const intern = (list: string[], v: string) => { let i = list.indexOf(v); if (i < 0) i = list.push(v) - 1; return i }
const title = (s: string) => s.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
const TYPE: Record<string, string> = { normal: 'Normal', holo: 'Holo', reverse: 'Reverse holo', metal: 'Metal', lenticular: 'Lenticular' }

export function label(v: any): string {
  const stamps = [v.stamp ?? []].flat(), extra: string[] = []
  if (stamps.includes('1st-edition')) extra.push('1st Edition')
  if (v.subtype) extra.push(title(v.subtype))
  if (v.foil) extra.push(title(v.foil) + ' foil')
  for (const s of stamps) if (s !== '1st-edition') extra.push(title(s) + ' stamp')
  if (v.size === 'jumbo') extra.push('Jumbo')
  return [TYPE[v.type] ?? title(v.type), ...extra].join(' · ')
}

function variants(card: any): any[] {
  const own = card.thirdParty ?? {}
  let list = card.variants
  if (list && !Array.isArray(list)) {
    const o = list; list = []
    for (const k of ['normal', 'holo', 'reverse']) if (o[k]) list.push({ type: k })
    if (o.firstEdition) list.push({ type: o.holo && !o.normal ? 'holo' : 'normal', stamp: ['1st-edition'] })
  }
  if (!list?.length) list = [{ type: 'normal' }]
  const seen = new Set<string>(), rows: any[] = []
  for (const v of list) {
    const t = v.thirdParty ?? (v.stamp || v.size === 'jumbo' || v.foil ? {} : own), l = label(v)
    if (seen.has(l)) continue
    seen.add(l)
    rows.push([intern(labels, l), t.tcgplayer ?? 0, t.cardmarket ?? 0])
  }
  return rows
}

for (const serieFile of readdirSync(root).filter(f => f.endsWith('.ts')).sort()) {
  const serieDir = join(root, serieFile.slice(0, -3))
  if (!existsSync(serieDir)) continue
  const serie = (await import(join(root, serieFile))).default
  if (SKIP_SERIES.has(serie.id)) continue
  for (const setFile of readdirSync(serieDir).filter(f => f.endsWith('.ts')).sort()) {
    const set = (await import(join(serieDir, setFile))).default, dir = join(serieDir, setFile.slice(0, -3))
    if (!set?.name?.en || !existsSync(dir)) continue
    const release = typeof set.releaseDate === 'string' ? set.releaseDate : set.releaseDate?.en ?? ''
    const s = sets.push([set.id, set.name.en, serie.id, serie.name.en, set.cardCount?.official ?? 0, release, set.thirdParty?.tcgplayer ?? 0, set.abbreviations?.official ?? '']) - 1
    for (const f of readdirSync(dir).filter(f => f.endsWith('.ts'))) {
      const c = (await import(join(dir, f))).default
      if (!c?.name?.en) continue
      cards.push([s, f.slice(0, -3), c.name.en, c.hp ?? 0, intern(rarities, c.rarity ?? 'None'), variants(c)])
    }
  }
}
cards.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1], 'en', { numeric: true }))
if (cards.length < 15000) throw Error('Catalog looks incomplete: ' + cards.length)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'catalog.json'), JSON.stringify({ v: 1, built: new Date().toISOString(), sets, rarities, labels, cards }))
const vs = cards.flatMap(c => c[5])
console.log(JSON.stringify({ sets: sets.length, cards: cards.length, variants: vs.length, tcg: vs.filter(v => v[1]).length, cm: vs.filter(v => v[2]).length, cardsWithTcg: cards.filter(c => c[5].some((v: any) => v[1])).length, cardsWithAny: cards.filter(c => c[5].some((v: any) => v[1] || v[2])).length }))
