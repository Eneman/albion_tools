// Quick sanity check for the refining chain math. Run with: node check.mjs
import { computeRequirements } from './src/lib/calculate.js'
import { bulkCompute } from './src/lib/bulk.js'
import {
  RAW_IDS,
  REFINED_IDS,
  detectCells,
  iconTemplate,
  matchRegion,
  mergeStacks,
  mergeStock,
  ncc,
  normalizeRgb,
  quantityFromText,
} from './src/lib/screenshotImport.js'
import {
  enchantOptions,
  iconOf,
  isValidTarget,
  makeId,
  maxEnchantOf,
  outputPerCraft,
  parseId,
  resourceName,
} from './src/data/resources.js'
import { MARKET_ITEMS } from './src/data/marketItems.js'
import {
  BLACK_MARKET,
  CITIES,
  HOSTS,
  SALES_TAX,
  buildBatches,
  computeFlip,
  priceUrl,
  rankFlips,
  timeAgo,
} from './src/lib/market.js'

const fail = (msg) => {
  console.error('FAIL:', msg)
  process.exitCode = 1
}
const eq = (actual, expected, label) => {
  if (actual !== expected) fail(`${label}: expected ${expected}, got ${actual}`)
  else console.log(`ok  ${label} = ${actual}`)
}

// --- T5 Brick, want 10, nothing owned -------------------------------
// 10 T5 Brick → 30 T5 Stone + 10 T4 Brick
//             → 20 T4 Stone + 10 T3 Brick
//             → 20 T3 Stone + 10 T2 Brick
//             → 10 T2 Stone (T2 refine = 1 raw)
{
  const rows = computeRequirements('stone:5:refined', 10, {})
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('stone:5:refined'), 10, 'T5 Brick missing')
  eq(get('stone:5:raw'), 30, 'T5 Stone missing')
  eq(get('stone:4:refined'), 10, 'T4 Brick missing')
  eq(get('stone:4:raw'), 20, 'T4 Stone missing')
  eq(get('stone:3:refined'), 10, 'T3 Brick missing')
  eq(get('stone:3:raw'), 20, 'T3 Stone missing')
  eq(get('stone:2:refined'), 10, 'T2 Brick missing')
  eq(get('stone:2:raw'), 10, 'T2 Stone missing (1 per refine)')
  eq(rows.length, 8, 'row count')
}

// --- Owning intermediates reduces what must be crafted ---------------
// Want 10 T5 Brick but already own 4 T4 Brick and 10 T3 Brick:
// T4 Brick to craft = 10 - 4 = 6 → 12 T4 Stone + 6 T3 Brick
// T3 Brick needed = 6, all owned → nothing below it.
{
  const rows = computeRequirements('stone:5:refined', 10, {
    'stone:4:refined': '4',
    'stone:3:refined': '10',
  })
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('stone:5:raw'), 30, 'T5 Stone still 30')
  eq(get('stone:4:refined'), 6, 'T4 Brick missing 6')
  eq(get('stone:4:raw'), 12, 'T4 Stone missing 12')
  eq(get('stone:3:refined'), 0, 'T3 Brick fully covered')
  eq(
    rows.some((r) => r.id === 'stone:3:raw'),
    false,
    'no T3 Stone row (T3 Brick needs no crafting)',
  )
  eq(rows.some((r) => r.id === 'stone:2:raw'), false, 'T2 chain dropped entirely')
}

// --- Owning the target itself ---------------------------------------
{
  const rows = computeRequirements('ore:8:refined', 100, { 'ore:8:refined': '40' })
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('ore:8:refined'), 60, 'T8 Metal: craft only 60')
  eq(get('ore:8:raw'), 300, 'T8 Ore = 60 × 5')
  eq(get('ore:7:refined'), 60, 'T7 Metal = 60')
  eq(get('ore:7:raw'), 300, 'T7 Ore = 60 × 5')
  eq(get('ore:6:raw'), 240, 'T6 Ore = 60 × 4')
  eq(get('ore:5:raw'), 180, 'T5 Ore = 60 × 3')
  eq(get('ore:4:raw'), 120, 'T4 Ore = 60 × 2')
  eq(get('ore:3:raw'), 120, 'T3 Ore = 60 × 2')
  eq(get('ore:2:raw'), 60, 'T2 Ore = 60 × 1')
}

// --- T2 has no previous refined -------------------------------------
{
  const rows = computeRequirements('cotton:2:refined', 7, {})
  eq(rows.length, 2, 'T2 Cloth: only itself + raw')
  eq(rows.find((r) => r.id === 'cotton:2:raw')?.missing, 7, 'T2 Cotton = 7 × 1')
}

// --- Quantity 0 / garbage input -------------------------------------
{
  eq(computeRequirements('wood:6:refined', 0, {}).length, 0, 'quantity 0 → no rows')
  eq(computeRequirements('wood:6:refined', -5, {}).length, 0, 'negative → no rows')
}

// --- Over-owning is clamped, never negative --------------------------
{
  const rows = computeRequirements('hide:4:refined', 5, { 'hide:4:raw': '999' })
  eq(rows.find((r) => r.id === 'hide:4:raw')?.missing, 0, 'over-owned raw → 0')
  eq(rows.find((r) => r.id === 'hide:4:refined')?.missing, 5, 'target still missing 5')
}

// --- Enchanted ids parse, round-trip and stay backward compatible ------
{
  eq(makeId('ore', 4, 'refined', 2), 'ore:4:refined@2', 'makeId appends @2')
  eq(makeId('ore', 4, 'refined', 0), 'ore:4:refined', 'grade 0 omits the suffix')
  const p = parseId('ore:4:refined@2')
  eq(p.type, 'ore', 'parseId type')
  eq(p.tier, 4, 'parseId tier')
  eq(p.kind, 'refined', 'parseId kind')
  eq(p.enchant, 2, 'parseId enchant')
  eq(parseId('stone:5:raw').enchant, 0, 'old ids read as grade 0')
  eq(parseId('stone:5:raw@2').kind, 'raw', 'raw ids carry a grade too')

  eq(isValidTarget('stone:5:refined@2'), true, 'stone target with a rock grade is valid')
  eq(isValidTarget('ore:4:refined@3'), true, 'T4 enchanted target is valid')
  eq(isValidTarget('ore:3:refined@1'), false, 'T3 has no enchanted variant')
  eq(isValidTarget('stone:9:refined'), false, 'unknown tier rejected')
}

// --- Names and icons of enchanted variants ----------------------------
{
  // T4 Fine Cloth, .1 — a real enchanted item with its own icon.
  eq(resourceName('cotton:4:refined@1'), 'T4 Uncommon Fine Cloth', 'EN enchanted name')
  eq(resourceName('cotton:4:refined@1', 'fr'), 'T4 Tissu délicat peu commun', 'FR enchanted name')
  eq(iconOf('cotton:4:refined@1'), 'icons/T4_CLOTH_LEVEL1.png', 'enchanted icon')
  eq(iconOf('ore:8:raw@3'), 'icons/T8_ORE_LEVEL3.png', 'enchanted raw icon')

  // Stone blocks are never enchanted: same icon and name as the plain block,
  // even though the id carries a grade (it describes the ROCK, not the block).
  eq(resourceName('stone:5:refined@2'), 'T5 Granite Block', 'stone name ignores grade')
  eq(iconOf('stone:5:refined@2'), 'icons/T5_STONEBLOCK.png', 'stone icon ignores grade')
  eq(resourceName('stone:5:raw@2'), 'T5 Rare Granite', 'stone rock name uses its grade')
  eq(iconOf('stone:5:raw@2'), 'icons/T5_ROCK_LEVEL2.png', 'stone rock icon uses its grade')
}

// --- T4 enchantment uses the PLAIN T3 input (T3 has no variants) ------
// 10 T4.1 Cloth → 20 T4.1 Fiber + 10 plain T3 Cloth
//               → 20 T3 Fiber + 10 T2 Cloth → 10 T2 Fiber
{
  const rows = computeRequirements('cotton:4:refined@1', 10, {})
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('cotton:4:refined@1'), 10, 'T4.1 Cloth missing')
  eq(get('cotton:4:raw@1'), 20, 'T4.1 Cotton = 10 × 2, same grade')
  eq(get('cotton:3:refined'), 10, 'T4.1 takes PLAIN T3 Cloth')
  eq(get('cotton:3:raw'), 20, 'T3 Cotton = 10 × 2')
  eq(get('cotton:2:refined'), 10, 'T2 Cloth = 10')
  eq(get('cotton:2:raw'), 10, 'T2 Cotton = 10 × 1')
  eq(rows.length, 6, 'T4.1 row count')
}

// --- From T5 up the grade propagates down to T4, then stops at T3 -----
{
  const rows = computeRequirements('ore:6:refined@2', 5, {})
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('ore:6:raw@2'), 20, 'T6.2 Ore = 5 × 4')
  eq(get('ore:5:refined@2'), 5, 'prev tier keeps grade .2')
  eq(get('ore:5:raw@2'), 15, 'T5.2 Ore = 5 × 3')
  eq(get('ore:4:refined@2'), 5, 'T4.2 input keeps grade .2')
  eq(get('ore:4:raw@2'), 10, 'T4.2 Titanium Ore = 5 × 2')
  eq(get('ore:3:refined'), 5, 'grade drops at T3 (no T3 variants)')
  eq(get('ore:3:raw'), 10, 'plain T3 Ore = 5 × 2')
  eq(get('ore:2:raw'), 5, 'plain T2 Ore = 5 × 1')
  eq(rows.some((r) => r.id === 'ore:3:refined@2'), false, 'no T3.2 row exists')
}

// --- Owning the enchanted target counts --------------------------------
{
  const rows = computeRequirements('ore:4:refined@1', 10, { 'ore:4:refined@1': '4' })
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('ore:4:refined@1'), 6, 'craft only the 6 still missing')
  eq(get('ore:4:raw@1'), 12, 'T4.1 Titanium Ore = 6 × 2')
  eq(get('ore:3:refined'), 6, 'plain T3 input = 6')
}

// --- Stone: enchanted rocks multiply the output ------------------------
// 100 T5 Blocks from .2 rocks: one craft = 3 rocks + 4 T4 blocks → 4 blocks
// → 25 crafts → 75 T5.2 Granite + 100 plain T4 Granite Block
{
  const rows = computeRequirements('stone:5:refined@2', 100, {})
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('stone:5:refined@2'), 100, 'T5 Block missing')
  eq(get('stone:5:raw@2'), 75, 'T5.2 Granite = ceil(100/4) × 3')
  eq(get('stone:4:refined'), 100, 'plain T4 Block = 1 per block out')
  eq(get('stone:4:raw'), 200, 'T4 Granite = 100 × 2')
  eq(get('stone:2:raw'), 100, 'T2 Granite = 100 × 1')
  eq(rows.length, 8, 'stone .2 row count')
}

// --- Stone: crafts are whole batches -----------------------------------
// 5 wanted from a ×4 recipe = 2 crafts → 6 rocks + 8 T4 blocks (→ 8 blocks)
{
  const rows = computeRequirements('stone:5:refined@2', 5, {})
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('stone:5:raw@2'), 6, 'ceil(5/4) × 3 rocks')
  eq(get('stone:4:refined'), 8, 'ceil(5/4) × 4 T4 blocks')
}

// --- Stone .1 / .3 multipliers, and plain stone unchanged --------------
{
  eq(
    computeRequirements('stone:6:refined@1', 8, {}).find((r) => r.id === 'stone:6:raw@1')?.missing,
    16,
    'T6 .1: ceil(8/2) × 4 rocks',
  )
  eq(
    computeRequirements('stone:8:refined@3', 8, {}).find((r) => r.id === 'stone:8:raw@3')?.missing,
    5,
    'T8 .3: ceil(8/8) × 5 rocks',
  )
  eq(
    computeRequirements('stone:8:refined@3', 8, {}).find((r) => r.id === 'stone:7:refined')
      ?.missing,
    8,
    'T8 .3 needs 8 plain T7 blocks',
  )
  eq(
    computeRequirements('stone:8:refined', 8, {}).find((r) => r.id === 'stone:8:raw')?.missing,
    40,
    'plain T8 stone untouched: 8 × 5',
  )
}

// --- Bulk: plain stock climbs to the highest tier held ----------------
// 100 T5 Granite → floor(100/3) = 33 crafts → 33 blocks; the top rocks are
// owned, everything below must be gathered.
{
  const { plans, rows } = bulkCompute({ 'stone:5:raw': '100' })
  eq(plans.length, 1, 'bulk: one stone plan')
  eq(plans[0].targetId, 'stone:5:refined', 'bulk: stone targets plain blocks')
  eq(plans[0].quantity, 33, 'bulk: 33 crafts from 100 granite')
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('stone:5:raw'), 0, 'bulk: top rocks all owned')
  eq(get('stone:4:raw'), 66, 'bulk: T4 Granite missing 66')
  eq(get('stone:3:raw'), 66, 'bulk: T3 Granite missing 66')
  eq(get('stone:2:raw'), 33, 'bulk: T2 Granite missing 33')
}

// --- Bulk: enchanted raws climb their own grade -----------------------
// 30 T5.1 Logs → 10 crafts of T5.1 Planks, with the plain T3/T2 bottom.
{
  const { plans, rows } = bulkCompute({ 'wood:5:raw@1': '30' })
  eq(plans.length, 1, 'bulk: one enchanted plan')
  eq(plans[0].targetId, 'wood:5:refined@1', 'bulk: .1 target')
  eq(plans[0].quantity, 10, 'bulk: 10 crafts from 30 logs')
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('wood:5:raw@1'), 0, 'bulk: enchanted top owned')
  eq(get('wood:4:raw@1'), 20, 'bulk: T4.1 Logs missing 20')
  eq(get('wood:3:raw'), 20, 'bulk: plain T3 bottom missing 20')
  eq(get('wood:2:raw'), 10, 'bulk: plain T2 bottom missing 10')
}

// --- Bulk: two grades share the plain T3/T2 bottom, no double-counting -
// Each chain asks for 20 T3 / 10 T2 Logs, but the bank holds only 25 / 15:
// the stock may be claimed once, the other chain shows the true shortfall.
{
  const { plans, rows } = bulkCompute({
    'wood:5:raw': '30',
    'wood:5:raw@1': '30',
    'wood:3:raw': '25',
    'wood:2:raw': '15',
  })
  eq(plans.length, 2, 'bulk: one plan per grade')
  eq(plans[0].targetId, 'wood:5:refined', 'bulk: plain plan first')
  eq(plans[1].targetId, 'wood:5:refined@1', 'bulk: .1 plan second')
  const get = (id) => rows.find((r) => r.id === id)
  eq(get('wood:3:raw').needed, 40, 'bulk: shared T3 demand = 20 + 20')
  eq(get('wood:3:raw').possessed, 25, 'bulk: T3 stock counted once')
  eq(get('wood:3:raw').missing, 15, 'bulk: T3 shortfall = 40 - 25')
  eq(get('wood:2:raw').needed, 20, 'bulk: shared T2 demand = 10 + 10')
  eq(get('wood:2:raw').missing, 5, 'bulk: T2 shortfall = 20 - 15')
}

// --- Bulk: stone mixes rock grades at the top tier ---------------------
// 100 plain + 40 .2 T5 Granite → 33 plain crafts (33 blocks) and 13 .2
// crafts (13 × 4 = 52 blocks) → a single plan of 85 blocks.
{
  const { plans, rows } = bulkCompute({ 'stone:5:raw': '100', 'stone:5:raw@2': '40' })
  eq(plans.length, 1, 'bulk: stone stays a single plan')
  eq(plans[0].quantity, 85, 'bulk: 33 + 13×4 blocks')
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('stone:5:raw'), 0, 'bulk: plain rocks owned')
  eq(get('stone:5:raw@2'), 0, 'bulk: .2 rocks owned')
  eq(get('stone:4:raw'), 170, 'bulk: 85 blocks need 170 T4 Granite')
  eq(get('stone:2:raw'), 85, 'bulk: T2 Granite = 85')
}

// --- Bulk: enchanted grades below T4 never plan ------------------------
{
  const none = bulkCompute({ 'wood:3:raw@1': '10' })
  eq(none.plans.length, 0, 'bulk: no T3.1 plan exists')
  eq(none.rows.length, 0, 'bulk: no rows either')
  eq(bulkCompute({}).plans.length, 0, 'bulk: empty stock → no plans')
}

// --- Bulk: T2 refines 1 raw per craft ----------------------------------
{
  eq(bulkCompute({ 'ore:2:raw': '7' }).plans[0].quantity, 7, 'bulk: T2 = 1 per refine')
}

// --- .4 (Pristine): available everywhere except stone ------------------
{
  eq(maxEnchantOf('ore'), 4, 'non-stone types reach .4')
  eq(maxEnchantOf('stone'), 3, 'stone stops at .3 (no pristine rocks)')
  eq(JSON.stringify(enchantOptions(5, 'ore')), '[0,1,2,3,4]', 'T5 ore offers .0–.4')
  eq(JSON.stringify(enchantOptions(5, 'stone')), '[0,1,2,3]', 'T5 stone offers .0–.3')
  eq(JSON.stringify(enchantOptions(3, 'ore')), '[0]', 'T3 still offers .0 only')

  eq(isValidTarget('ore:5:refined@4'), true, 'T5.4 Metal Bar is a valid target')
  eq(isValidTarget('stone:5:refined@4'), false, 'stone .4 target is rejected')
  eq(isValidTarget('ore:3:refined@4'), false, 'T3 .4 is rejected')

  eq(resourceName('ore:5:refined@4'), 'T5 Pristine Titanium Steel Bar', 'EN .4 refined name')
  eq(resourceName('ore:5:refined@4', 'fr'), 'T5 Barre de titane en parfait état', 'FR .4 refined name')
  eq(resourceName('wood:6:raw@4'), 'T6 Pristine Bloodoak Logs', 'EN .4 raw name')
  eq(resourceName('wood:6:raw@4', 'fr'), 'T6 Troncs de chêne rouge en parfait état', 'FR .4 raw name')
  eq(iconOf('ore:5:refined@4'), 'icons/T5_METALBAR_LEVEL4.png', '.4 refined icon')
  eq(iconOf('wood:6:raw@4'), 'icons/T6_WOOD_LEVEL4.png', '.4 raw icon')

  // An impossible stone .4 id degrades to the plain name/icon instead of
  // pointing at a LEVEL4 rock that does not exist.
  eq(resourceName('stone:5:raw@4'), 'T5 Granite', 'stone .4 name falls back to plain')
  eq(iconOf('stone:5:raw@4'), 'icons/T5_ROCK.png', 'stone .4 icon falls back to plain')
}

// --- .4 chain: grade propagates T5 → T4, then drops at T3 --------------
// 5 T5.4 Metal Bar → 15 T5.4 Ore + 5 T4.4 Metal Bar → 10 T4.4 Ore
//                  → 5 plain T3 Bar → 10 T3 Ore → 5 T2 Ore
{
  const rows = computeRequirements('ore:5:refined@4', 5, {})
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('ore:5:refined@4'), 5, 'T5.4 Bar missing')
  eq(get('ore:5:raw@4'), 15, 'T5.4 Ore = 5 × 3')
  eq(get('ore:4:refined@4'), 5, 'prev tier keeps .4')
  eq(get('ore:4:raw@4'), 10, 'T4.4 Ore = 5 × 2')
  eq(get('ore:3:refined'), 5, 'grade drops at T3')
  eq(get('ore:3:raw'), 10, 'plain T3 Ore = 10')
  eq(get('ore:2:raw'), 5, 'plain T2 Ore = 5')
}

// --- Stone yield math still stops at ×8 --------------------------------
{
  eq(outputPerCraft('stone', 5, 3), 8, 'stone .3 yields ×8')
  eq(outputPerCraft('stone', 5, 4), 16, 'stone .4 would yield ×16 (unreachable)')
  eq(outputPerCraft('ore', 5, 4), 1, 'non-stone .4 still yields 1')
}

// --- Bulk: .4 stock climbs its own chain; stone has no .4 --------------
{
  const { plans, rows } = bulkCompute({ 'ore:5:raw@4': '30' })
  eq(plans.length, 1, 'bulk: one .4 plan')
  eq(plans[0].targetId, 'ore:5:refined@4', 'bulk: .4 target')
  eq(plans[0].quantity, 10, 'bulk: 10 crafts from 30 ore')
  const get = (id) => rows.find((r) => r.id === id)?.missing
  eq(get('ore:5:raw@4'), 0, 'bulk: .4 top ore owned')
  eq(get('ore:4:raw@4'), 20, 'bulk: T4.4 Ore missing 20')
  eq(get('ore:3:raw'), 20, 'bulk: plain T3 bottom missing 20')

  eq(bulkCompute({ 'stone:5:raw@4': '10' }).plans.length, 0, 'bulk: stone .4 plans nothing')
}

// --- Craft-max-all: enough stock refines everything, nothing missing -----
// Ore, plain, raw: T5=10 T4=20 T3=100 T2=100 (T2=1, T3=2, T4=2, T5=3 raw).
// Each tier's own raw is fully used; the plan is the leftover per tier.
{
  const { plans, rows } = bulkCompute(
    { 'ore:5:raw': '10', 'ore:4:raw': '20', 'ore:3:raw': '100', 'ore:2:raw': '100' },
    { craftMaxAll: true },
  )
  const qty = (id) => plans.find((p) => p.targetId === id)?.quantity
  eq(plans.length, 4, 'maxall: one plan per tier')
  eq(qty('ore:2:refined'), 50, 'maxall: T2 bar = 50')
  eq(qty('ore:3:refined'), 40, 'maxall: T3 bar = 40 (10 pushed up)')
  eq(qty('ore:4:refined'), 7, 'maxall: T4 bar = 7 (3 pushed up)')
  eq(qty('ore:5:refined'), 3, 'maxall: T5 bar = 3 (top)')
  eq(rows.length, 0, 'maxall: nothing missing when stock is sufficient')
}

// --- Craft-max-all: the Missing list shows what to gather, top-down ------
// 1000 T5 + 2000 T4 ore, no T3/T2. Using all T5 (333 bars) needs 333 T4 bars;
// all T4 (1000 bars) leaves 667; those 1000 T4 bars need 1000 T3 bars → the
// shortfall cascades to raw: 2000 T3 ore + 1000 T2 ore.
{
  const { plans, rows } = bulkCompute(
    { 'ore:5:raw': '1000', 'ore:4:raw': '2000' },
    { craftMaxAll: true },
  )
  const qty = (id) => plans.find((p) => p.targetId === id)?.quantity
  eq(qty('ore:5:refined'), 333, 'maxall: 333 T5 bars (all T5 ore)')
  eq(qty('ore:4:refined'), 667, 'maxall: 667 T4 bars left after T5 took 333')
  eq(qty('ore:3:refined'), undefined, 'maxall: no T3 bar (no T3 ore)')
  const miss = (id) => rows.find((r) => r.id === id)?.missing
  eq(miss('ore:5:raw'), undefined, 'maxall: T5 ore fully owned (no missing row)')
  eq(miss('ore:4:raw'), undefined, 'maxall: T4 ore fully owned (no missing row)')
  eq(miss('ore:3:raw'), 2000, 'maxall: need 2000 T3 ore')
  eq(miss('ore:2:raw'), 1000, 'maxall: need 1000 T2 ore')
}

// --- Craft-max-all: stone reports the block shortfall as plain rocks -----
{
  const { plans, rows } = bulkCompute(
    { 'stone:5:raw': '10', 'stone:4:raw': '20', 'stone:3:raw': '100', 'stone:2:raw': '100' },
    { craftMaxAll: true },
  )
  const qty = (id) => plans.find((p) => p.targetId === id)?.quantity
  eq(qty('stone:2:refined'), 50, 'maxall stone: T2 block = 50')
  eq(qty('stone:3:refined'), 40, 'maxall stone: T3 block = 40')
  eq(qty('stone:4:refined'), 7, 'maxall stone: T4 block = 7')
  eq(qty('stone:5:refined'), 3, 'maxall stone: T5 block = 3')
  eq(rows.length, 0, 'maxall stone: sufficient stock → nothing missing')
}

// --- Craft-max-all: enchanted grade climbs on the plain bottom ----------
// Wood .1: T4.1 raw = 20; plain T3 = 100, T2 = 100. Plain runs first
// (T2→100, T3→50); then T4.1 consumes 10 plain T3 (40 left).
{
  const { plans, rows } = bulkCompute(
    { 'wood:4:raw@1': '20', 'wood:3:raw': '100', 'wood:2:raw': '100' },
    { craftMaxAll: true },
  )
  const qty = (id) => plans.find((p) => p.targetId === id)?.quantity
  eq(qty('wood:2:refined'), 50, 'maxall: plain T2 plank = 50')
  eq(qty('wood:3:refined'), 40, 'maxall: plain T3 plank = 40 after .1 took 10')
  eq(qty('wood:4:refined@1'), 10, 'maxall: T4.1 plank = 10')
  eq(rows.length, 0, 'maxall: enchanted chain fully covered')
}

// --- Craft-max-all: a gap in the chain shows the missing to bridge it ----
// No T4 ore: using all T5 (3 bars) needs 3 T4 bars → 6 T4 ore missing; the
// T5 plan is still shown (ambitious) alongside that shortfall.
{
  const { plans, rows } = bulkCompute(
    { 'ore:5:raw': '10', 'ore:3:raw': '100', 'ore:2:raw': '100' },
    { craftMaxAll: true },
  )
  const qty = (id) => plans.find((p) => p.targetId === id)?.quantity
  eq(qty('ore:5:refined'), 3, 'maxall: T5 plan shown despite the gap')
  eq(qty('ore:3:refined'), 47, 'maxall: T3 = 50 − 3 fed to T4')
  const miss = (id) => rows.find((r) => r.id === id)?.missing
  eq(miss('ore:4:raw'), 6, 'maxall: need 6 T4 ore to bridge the gap')
}

// --- Craft-max-all: empty stock plans nothing ---------------------------
{
  const { plans, rows } = bulkCompute({}, { craftMaxAll: true })
  eq(plans.length, 0, 'maxall: empty stock → no plans')
  eq(rows.length, 0, 'maxall: empty stock → no rows')
}

// --- Screenshot import: template set ------------------------------------
{
  eq(RAW_IDS.length, 130, 'import: 130 raw template ids')
  eq(RAW_IDS.includes('stone:2:raw'), true, 'import: plain T2 stone included')
  eq(RAW_IDS.includes('ore:8:raw@4'), true, 'import: pristine T8 ore included')
  eq(RAW_IDS.includes('stone:4:raw@3'), true, 'import: stone .3 included')
  eq(RAW_IDS.includes('stone:8:raw@4'), false, 'import: stone has no .4')
  eq(RAW_IDS.includes('ore:3:raw@1'), false, 'import: no enchanted raw below T4')

  eq(REFINED_IDS.length, 130, 'import: 130 refined template ids')
  eq(REFINED_IDS.includes('ore:5:refined@4'), true, 'import: pristine bar included')
  eq(REFINED_IDS.includes('stone:5:refined'), true, 'import: plain block included')
  eq(REFINED_IDS.includes('ore:3:refined@1'), false, 'import: no enchanted refined below T4')
}

// --- Screenshot import: vectors, matching, grid, stock merging ----------
// Deterministic RGBA image builder: fn(x, y) → [r, g, b].
const mkImg = (w, h, fn) => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y)
      const p = (y * w + x) * 4
      data[p] = r
      data[p + 1] = g
      data[p + 2] = b
      data[p + 3] = 255
    }
  }
  return { width: w, height: h, data }
}
const pat = (x, y) => (x * 31 + y * 17 + x * y * 7) % 256
const sumSq = (v) => v.reduce((acc, x) => acc + x * x, 0)

{
  const flat = normalizeRgb(mkImg(8, 8, () => [120, 120, 120]), 0, 0, 8, 8)
  eq([...flat].every((v) => v === 0), true, 'import: flat region → zero vector')

  const varied = normalizeRgb(mkImg(64, 64, (x, y) => [pat(x, y), pat(x, y), pat(x, y)]), 0, 0, 64, 64)
  eq(Math.abs(sumSq(varied) - 1) < 1e-4, true, 'import: vector is unit length')
  eq(Math.abs(ncc(varied, varied) - 1) < 1e-6, true, 'import: ncc with itself = 1')
}

{
  const tpl = mkImg(32, 32, (x, y) => [pat(x, y), pat(x, y), pat(x, y)])
  const templates = [{ id: 'ore:5:raw', raw: true, vec: iconTemplate(tpl) }]
  const shot = mkImg(96, 96, (x, y) => {
    if (x >= 32 && x < 64 && y >= 32 && y < 64) return [pat(x - 32, y - 32), pat(x - 32, y - 32), pat(x - 32, y - 32)]
    return [10, 10, 10]
  })

  const hit = matchRegion(shot, { x: 32, y: 32, w: 32, h: 32 }, templates, { minScore: 0.7 })
  eq(hit?.id, 'ore:5:raw', 'import: pattern region identified')
  eq(hit.score > 0.99, true, 'import: exact match scores ~1')

  const miss = matchRegion(shot, { x: 0, y: 0, w: 32, h: 32 }, templates, { minScore: 0.7 })
  eq(miss, null, 'import: empty region rejected')

  // A two-pixel-off box is recovered by the shift search.
  const shifted = matchRegion(shot, { x: 34, y: 34, w: 32, h: 32 }, templates, {
    minScore: 0.7,
    shifts: [-2, 0, 2],
  })
  eq(shifted?.id, 'ore:5:raw', 'import: shift search recovers an off-by-two box')

  // Fractional rects must not index pixel data with floats — that would
  // NaN-poison the vector and silently kill all matches.
  const floatVec = normalizeRgb(shot, 32.4, 32.4, 31.2, 31.2)
  eq([...floatVec].some(Number.isNaN), false, 'import: fractional rect produces no NaN')
  // And with an image-like (smooth) pattern, a fractional box still matches:
  // nearest-sampling drift costs a little correlation, not everything.
  const smooth = (x, y) => 128 + 90 * Math.sin(x / 5) * Math.cos(y / 6)
  const smoothTpl = mkImg(32, 32, (x, y) => [smooth(x, y), smooth(x, y), smooth(x, y)])
  const smoothTemplates = [{ id: 'ore:5:raw', raw: true, vec: iconTemplate(smoothTpl) }]
  const smoothShot = mkImg(96, 96, (x, y) => {
    if (x >= 32 && x < 64 && y >= 32 && y < 64) return [smooth(x - 32, y - 32), smooth(x - 32, y - 32), smooth(x - 32, y - 32)]
    return [10, 10, 10]
  })
  const floatHit = matchRegion(smoothShot, { x: 32.4, y: 32.4, w: 31.2, h: 31.2 }, smoothTemplates, { minScore: 0.7 })
  eq(floatHit?.id, 'ore:5:raw', 'import: fractional rect still matches')
}

{
  // Synthetic chest: 60×60 slots on a 70px pitch (10px gaps), from (30, 40).
  const img = mkImg(600, 400, (x, y) => {
    const sx = (((x - 30) % 70) + 70) % 70
    const sy = (((y - 40) % 70) + 70) % 70
    const v = sx < 60 && sy < 60 ? 90 : 24
    return [v, v, v]
  })
  const cells = detectCells(img)
  eq(cells.length > 0, true, 'import: synthetic grid detected')
  const xs = [...new Set(cells.map((c) => c.x))].sort((a, b) => a - b)
  eq(xs.length >= 7, true, 'import: several slot columns found')
  eq(
    xs.every((x, i) => i === 0 || x - xs[i - 1] === 70),
    true,
    'import: column pitch recovered (70px)',
  )
  // Some box must contain the centre of the first slot column (x=60).
  eq(cells.some((c) => c.x <= 60 && 60 < c.x + c.w), true, 'import: slots fall inside boxes')

  eq(detectCells(mkImg(120, 120, () => [40, 40, 40])).length, 0, 'import: featureless image → no grid')

  // Template-validated detection on a chest-like image: 60px content blocks
  // on a 70px lattice with 10px gaps, different smooth patterns per cell (like
  // mixed icons), so only the cell borders align across the image. With the
  // matching template set, validation must recover the phase whose boxes land
  // on the content blocks.
  const cellPat = (seed, x, y) =>
    128 + 55 * Math.sin(x / 8 + seed * 1.7) * Math.cos(y / 10 + seed * 0.9) + 35 * Math.sin((x + 1.3 * y) / 6 + seed)
  const patterned = mkImg(490, 350, (x, y) => {
    const px = (((x - 30) % 70) + 70) % 70
    const py = (((y - 40) % 70) + 70) % 70
    if (px >= 60 || py >= 60) return [24, 24, 24]
    const cx = Math.floor((x - 30) / 70)
    const cy = Math.floor((y - 40) / 70)
    const seed = (((cx * 7 + cy * 13) % 4) + 4) % 4
    const v = cellPat(seed, px, py)
    return [v, v, v]
  })
  const templates = [0, 1, 2, 3].map((seed) => ({
    id: `ore:5:raw@${seed}`,
    raw: true,
    // Content only — a template cropped to the icon art, exactly like the
    // cells are cropped to theirs by bandBbox.
    vec: iconTemplate(mkImg(60, 60, (x, y) => {
      const v = cellPat(seed, x, y)
      return [v, v, v]
    })),
  }))
  const validated = detectCells(patterned, templates)
  eq(validated.length > 0, true, 'import: validated detection finds a grid')
  const vHit = matchRegion(patterned, validated[0], templates, { shifts: [0], minScore: -Infinity })
  eq(vHit.score > 0.9, true, 'import: validated phase matches its template')
}

{
  eq(quantityFromText('1234'), 1234, 'import: digits parse')
  eq(quantityFromText('1,234'), 1234, 'import: separators stripped')
  eq(quantityFromText('abc'), null, 'import: no digits → null')

  eq(mergeStacks([{ id: 'a', quantity: 2 }, { id: 'a', quantity: 3 }, { id: 'b', quantity: 0 }]).length, 1, 'import: stacks summed per id')
  eq(mergeStacks([{ id: 'a', quantity: 2 }, { id: 'a', quantity: 3 }])[0].quantity, 5, 'import: same id adds up')

  const merged = mergeStock(
    { 'ore:5:raw': '10', 'wood:2:raw': '' },
    [{ id: 'ore:5:raw', quantity: 5 }, { id: 'ore:5:raw', quantity: 3 }, { id: 'wood:2:raw', quantity: 7 }],
  )
  eq(merged['ore:5:raw'], '18', 'import: adds to what is already there')
  eq(merged['wood:2:raw'], '7', 'import: empty cell becomes the detected amount')
}

// --- Flip: item catalog --------------------------------------------------
{
  eq(MARKET_ITEMS.length, 7014, 'market: 7014 T4–T8 gear/tool items')
  const cats = new Set(MARKET_ITEMS.map((r) => r[3]))
  eq(
    JSON.stringify([...cats].sort()),
    '["armor","bags","capes","offhands","tools","weapons"]',
    'market: exactly the six BM-active categories',
  )
  eq(
    MARKET_ITEMS.every((r) => /^T[4-8]_/.test(r[0]) && r[1] && r[2] && r[3]),
    true,
    'market: every row is T4–T8 with EN, FR and a category',
  )
  eq(new Set(MARKET_ITEMS.map((r) => r[0])).size, MARKET_ITEMS.length, 'market: no duplicate ids')
}

// --- Flip: batching keeps URLs under the API's 4096-char limit -----------
{
  const ids = MARKET_ITEMS.map((r) => r[0])
  const batches = buildBatches(ids)
  eq(
    batches.flat().length,
    ids.length,
    'market: batches cover every id once, in order',
  )
  eq(
    JSON.stringify(batches.flat()) === JSON.stringify(ids),
    true,
    'market: batch order preserved',
  )
  eq(batches.length > 25 && batches.length < 60, true, `market: ~30 batches (got ${batches.length})`)
  eq(
    batches.every((b) => priceUrl(HOSTS.europe, b, 'Fort Sterling').length < 4096),
    true,
    'market: every batch URL stays under 4096 chars',
  )
}

// --- Flip: profit math ---------------------------------------------------
{
  // Buy at 1000 in city, BM pays 1200, Premium tax 4% → proceeds 1152.
  const city = { sell_price_min: 1000 }
  const bm = { buy_price_max: 1200 }
  const flip = computeFlip(city, bm, SALES_TAX.premium)
  eq(flip.buy, 1000, 'flip: buy = city sell price min')
  eq(flip.sell, 1200, 'flip: sell = BM buy price max')
  eq(flip.tax, 48, 'flip: tax = 4% of 1200')
  eq(flip.profit, 152, 'flip: profit = 1152 − 1000')
  eq(Math.abs(flip.margin - 0.152) < 1e-9, true, 'flip: margin = profit / buy')

  const noPrem = computeFlip(city, bm, SALES_TAX.normal)
  eq(noPrem.tax, 96, 'flip: no-premium tax = 8% of 1200')
  eq(noPrem.profit, 104, 'flip: profit = 1104 − 1000')

  eq(computeFlip(city, { buy_price_max: 1040 }, SALES_TAX.normal), null, 'flip: break-even filtered out')
  eq(computeFlip({ sell_price_min: 0 }, bm, SALES_TAX.premium), null, 'flip: no city order → null')
  eq(computeFlip(city, { buy_price_max: 0 }, SALES_TAX.premium), null, 'flip: no BM order → null')
  eq(computeFlip(null, null, SALES_TAX.premium), null, 'flip: missing rows → null')
}

// --- Flip: quality-aware ranking -----------------------------------------
{
  // City sells q1 at 1000; the BM buys q1 at 1200 and q5 at 99999.
  // A normal item can only fill orders up to quality 1 — never the q5 order.
  const rows = [
    {
      item_id: 'T4_2H_BOW',
      quality: 1,
      city: 'Lymhurst',
      sell_price_min: 1000,
      sell_price_min_date: '2026-12-03T10:00:00',
      buy_price_max: 0,
    },
    {
      item_id: 'T4_2H_BOW',
      quality: 1,
      city: BLACK_MARKET,
      buy_price_max: 1200,
      buy_price_max_date: '2026-12-03T09:30:00',
      sell_price_min: 0,
    },
    { item_id: 'T4_2H_BOW', quality: 5, city: BLACK_MARKET, buy_price_max: 99999 },
    // Losing trade: 400 × 0.96 < 500.
    { item_id: 'T4_AXE', quality: 1, city: 'Lymhurst', sell_price_min: 500 },
    { item_id: 'T4_AXE', quality: 1, city: BLACK_MARKET, buy_price_max: 400 },
  ]
  const flips = rankFlips(rows, 'Lymhurst', SALES_TAX.premium)
  eq(flips.length, 1, 'rank: only profitable trades survive')
  eq(flips[0].id, 'T4_2H_BOW', 'rank: the losing axe is filtered out')
  eq(flips[0].buyQuality, 1, 'rank: buy quality from the city row')
  eq(flips[0].sellQuality, 1, 'rank: cannot fill a higher-quality order')
  eq(flips[0].sell, 1200, 'rank: ignores the unfillable q5 order')
  eq(flips[0].buyDate, '2026-12-03T10:00:00', 'rank: carries the city price date')
  eq(flips[0].sellDate, '2026-12-03T09:30:00', 'rank: carries the BM price date')
}

{
  // Masterpiece in the city (5000); the BM only has Good (6000) and
  // Outstanding (5500) orders — both fillable, the better one wins.
  const rows = [
    { item_id: 'X', quality: 5, city: 'Lymhurst', sell_price_min: 5000 },
    { item_id: 'X', quality: 3, city: BLACK_MARKET, buy_price_max: 5500 },
    { item_id: 'X', quality: 2, city: BLACK_MARKET, buy_price_max: 6000 },
  ]
  const flips = rankFlips(rows, 'Lymhurst', SALES_TAX.premium)
  eq(flips.length, 1, 'rank: one trade per buy quality')
  eq(flips[0].buyQuality, 5, 'rank: buys a masterpiece')
  eq(flips[0].sellQuality, 2, 'rank: a better item fills the lower order')
  eq(flips[0].sell, 6000, 'rank: picks the highest qualifying order (5500 loses)')
  eq(flips[0].profit, 760, 'rank: 6000 × 0.96 − 5000')
}

{
  // Good item (q2); the BM has a Normal order at 1100 and an Outstanding
  // one at 90000 — only the lower order is fillable.
  const rows = [
    { item_id: 'Z', quality: 2, city: 'Lymhurst', sell_price_min: 1000 },
    { item_id: 'Z', quality: 1, city: BLACK_MARKET, buy_price_max: 1100 },
    { item_id: 'Z', quality: 3, city: BLACK_MARKET, buy_price_max: 90000 },
  ]
  const flips = rankFlips(rows, 'Lymhurst', SALES_TAX.premium)
  eq(flips.length, 1, 'rank: higher-quality BM orders are unreachable')
  eq(flips[0].sellQuality, 1, 'rank: never fills an order above its own quality')
  eq(flips[0].sell, 1100, 'rank: takes the fillable order')
}

{
  // Two sellable city qualities against one BM order → two separate trades.
  const rows = [
    { item_id: 'Y', quality: 1, city: 'Lymhurst', sell_price_min: 1000 },
    { item_id: 'Y', quality: 5, city: 'Lymhurst', sell_price_min: 2000 },
    { item_id: 'Y', quality: 1, city: BLACK_MARKET, buy_price_max: 3000 },
  ]
  const flips = rankFlips(rows, 'Lymhurst', SALES_TAX.premium)
  eq(flips.length, 2, 'rank: every city quality becomes its own trade')
  eq(flips[0].buyQuality, 1, 'rank: highest profit first (1880 > 880)')
  eq(flips[1].buyQuality, 5, 'rank: the masterpiece trade sorts second')
}

{
  // Sorting: bigger profit first.
  const ranked = rankFlips(
    [
      { item_id: 'A', quality: 1, city: 'Lymhurst', sell_price_min: 100 },
      { item_id: 'A', quality: 1, city: BLACK_MARKET, buy_price_max: 130 },
      { item_id: 'B', quality: 1, city: 'Lymhurst', sell_price_min: 100 },
      { item_id: 'B', quality: 1, city: BLACK_MARKET, buy_price_max: 5000 },
    ],
    'Lymhurst',
    SALES_TAX.premium,
  )
  eq(ranked[0].id, 'B', 'rank: highest profit sorts first')
  eq(ranked[1].id, 'A', 'rank: lower profit sorts second')
  eq(CITIES.length, 7, 'market: 7 selectable cities')
}

// --- Flip: price-update timestamps ---------------------------------------
{
  const now = Date.parse('2026-12-03T12:00:00Z')
  eq(timeAgo(undefined, now), null, 'timeAgo: missing date → null')
  eq(timeAgo('not a date', now), null, 'timeAgo: unparseable → null')
  eq(timeAgo('', now), null, 'timeAgo: empty string → null')
  eq(
    JSON.stringify(timeAgo('2026-12-03T11:59:40', now)),
    '{"n":0,"unit":"now"}',
    'timeAgo: under a minute → now',
  )
  eq(JSON.stringify(timeAgo('2026-12-03T11:30:00', now)), '{"n":30,"unit":"min"}', 'timeAgo: 30 min')
  eq(JSON.stringify(timeAgo('2026-12-03T07:00:00', now)), '{"n":5,"unit":"h"}', 'timeAgo: 5 h')
  eq(JSON.stringify(timeAgo('2026-12-01T12:00:00', now)), '{"n":2,"unit":"d"}', 'timeAgo: 2 d')
  eq(
    JSON.stringify(timeAgo('2026-12-03T11:59:40Z', now)),
    '{"n":0,"unit":"now"}',
    'timeAgo: respects an explicit Z',
  )
  eq(
    JSON.stringify(timeAgo('2026-12-03T13:30:00', now)),
    '{"n":0,"unit":"now"}',
    'timeAgo: future dates clamp to now',
  )
}

console.log(process.exitCode ? '\nSome checks failed.' : '\nAll checks passed.')
