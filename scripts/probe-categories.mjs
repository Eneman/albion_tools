/**
 * One-off probe: which item categories does the Black Market actually buy?
 *
 * Picks a handful of real ids per category from the ao-bin-dumps cache and
 * queries the Europe API with locations=Black Market. A category whose sample
 * shows no buy orders is a candidate to drop from the market tool's scan.
 *
 * Usage: node scripts/probe-categories.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CACHE = join(tmpdir(), 'albion-items.json')
if (!existsSync(CACHE)) {
  console.error('run scripts/gen-market-items.mjs first (it downloads the dump)')
  process.exit(1)
}
const items = JSON.parse(readFileSync(CACHE, 'utf8'))
const ids = items.map((i) => i.UniqueName).filter(Boolean)

const EXCLUDE =
  /NONTRADABLE|(^|_)T1_|^PLAYERISLAND|HIDEOUT|(^|_)QUEST|^UNIQUE_|ARENA|CASTLE|TUTORIAL|T\d+_JOURNAL|T\d+_FURNITUREITEM|T\d+_FARM|T\d+_LABOURER|^SKIN_|T\d+_TRASH|T\d+_TOKEN|GVGSEASON|T\d+_SKILLBOOK/

const CATEGORIES = {
  weapons: (i) => /^T\d+_(2H_(?!TOOL)|MAIN_)/.test(i),
  armor: (i) => /^T\d+_(HEAD|ARMOR|SHOES)_/.test(i),
  offhands: (i) => /^T\d+_OFF_/.test(i),
  capes: (i) => /^T\d+_(CAPE|CAPEITEM)(@|_|$)/.test(i),
  bags: (i) => /^T\d+_BAG(@|_|$)/.test(i),
  artifacts: (i) => /^T\d+_ARTEFACT_/.test(i),
  food: (i) => /^T\d+_(MEAL|FISH)_/.test(i),
  potions: (i) => /^T\d+_POTION_/.test(i),
  mounts: (i) => /^T\d+_MOUNT_/.test(i),
  backpacks: (i) => /^T\d+_BACKPACK_/.test(i),
  journals: (i) => /^T\d+_JOURNAL_/.test(i),
  furniture: (i) => /^T\d+_FURNITUREITEM_/.test(i),
  runesSouls: (i) => /^T\d+_(RUNE|SOUL|RELIC|ESSENCE|SHARD)(_|$)/.test(i),
  resources: (i) => /^T\d+_(WOOD|ORE|HIDE|FIBER|ROCK|PLANKS|METALBAR|LEATHER|CLOTH|STONEBLOCK)_/.test(i),
  lowTierGear: (i) => /^T[23]_(2H_|MAIN_|HEAD_|ARMOR_|SHOES_|OFF_)/.test(i),
}

/** Deterministic sample: every Nth id, capped at `count`. */
const sample = (list, count) => {
  const step = Math.max(1, Math.floor(list.length / count))
  const out = []
  for (let i = 0; i < list.length && out.length < count; i += step) out.push(list[i])
  return out
}

const groups = {}
for (const [name, fn] of Object.entries(CATEGORIES)) {
  const list = ids.filter((id) => !EXCLUDE.test(id) && fn(id))
  groups[name] = sample(list, 8)
}

const allIds = Object.values(groups).flat()
const url =
  'https://europe.albion-online-data.com/api/v2/stats/prices/' +
  allIds.join(',') +
  '?locations=Black%20Market&qualities=1'
const res = await fetch(url, { headers: { 'Accept-Encoding': 'gzip' } })
if (!res.ok) {
  console.error('API error:', res.status)
  process.exit(1)
}
const rows = await res.json()
const byId = new Map(rows.map((r) => [r.item_id, r]))

console.log('category        sample  BM-buy>0  examples')
for (const [name, sampleIds] of Object.entries(groups)) {
  let active = 0
  const examples = []
  for (const id of sampleIds) {
    const row = byId.get(id)
    if (row && row.buy_price_max > 0) {
      active++
      if (examples.length < 2) examples.push(`${id}=${row.buy_price_max}`)
    }
  }
  console.log(
    `${name.padEnd(15)} ${String(sampleIds.length).padStart(4)}   ${String(active).padStart(7)}    ${examples.join('  ')}`,
  )
}
