import { computeRequirements, sortRows } from './calculate.js'
import {
  RECIPES,
  TIERS,
  TYPES,
  makeId,
} from '../data/resources.js'

/** Enchantment grades — .0 is the plain resource, .1–.4 exist from T4 up. */
export const GRADES = [0, 1, 2, 3, 4]

/** Stone has no pristine rocks: its grades stop at .3. */
const STONE_GRADES = [0, 1, 2, 3]

/** Grades a type's raw stock can come in (see `STONE_GRADES`). */
export const gradesFor = (type) => (type === 'stone' ? STONE_GRADES : GRADES)

const amount = (value) => {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * Bulk mode: given the raw stock the user owns (keyed by raw resource id,
 * enchantment included), work out what each type can be refined into and
 * everything still missing to get there.
 *
 * Non-stone types climb once per grade that has stock — enchanted raws
 * (.1–.4) refine into their own grade and each grade forms its own chain.
 * The chains only meet at the plain T3/T2 bottom, so they are walked one
 * after another against a shared copy of the inventory: each walk may only
 * spend what the previous ones left behind, which keeps shared raws from
 * being counted twice.
 *
 * Stone is different: blocks are never enchanted, so every grade of rock
 * feeds plain block production — enchanted rocks just yield ×2 / ×4 / ×8
 * blocks per craft. The top tier's output is derived from all the rock stock
 * held there; below it the walk meets a fixed block demand, spending
 * enchanted rocks first (never overshooting, so the previous tier's input
 * stays 1:1) and topping up with plain ones.
 *
 * @param {Record<string, string|number>} owned raw amounts keyed by id
 * @param {{ craftMaxAll?: boolean }} [options]
 * @returns {{ plans: Array<{type: string, tier: number, grade: number, targetId: string, quantity: number}>, rows: Array<{id: string, needed: number, possessed: number, missing: number}>}}
 */
export function bulkCompute(owned, { craftMaxAll = false } = {}) {
  if (craftMaxAll) return bulkComputeMaxAll(owned)

  const plans = []
  const rowsById = new Map()
  // Working copy of the stock: every chain spends from it as it walks.
  const inv = { ...owned }

  const absorb = (rows) => {
    for (const row of rows) {
      const seen = rowsById.get(row.id)
      if (seen) {
        seen.needed += row.needed
        // Possessions may never exceed the real stock, however many chains
        // looked at the same id.
        seen.possessed = Math.min(seen.possessed + row.possessed, amount(owned[row.id]))
        seen.missing += row.missing
      } else {
        rowsById.set(row.id, { ...row })
      }
      const left = amount(inv[row.id])
      if (left > 0) inv[row.id] = String(left - Math.min(left, row.needed))
    }
  }

  for (const { id: type } of TYPES) {
    if (type === 'stone') {
      const plan = stonePlan(inv)
      if (plan) {
        plans.push(plan)
        absorb(stoneRows(plan, inv))
      }
      continue
    }
    for (const grade of gradesFor(type)) {
      const chain = gradeChain(type, grade, inv)
      if (!chain) continue
      plans.push(chain)
      absorb(computeRequirements(chain.targetId, chain.quantity, inv))
    }
  }

  return { plans, rows: sortRows([...rowsById.values()]) }
}

/**
 * One chain per grade: the highest tier holding raw of that grade, refined
 * into that grade, in the number of whole crafts the stock affords.
 */
function gradeChain(type, grade, owned) {
  const tiers = grade === 0 ? TIERS : TIERS.filter((tier) => tier >= 4)
  let topTier = 0
  for (const tier of tiers) {
    if (amount(owned[makeId(type, tier, 'raw', grade)]) > 0) topTier = tier
  }
  if (topTier === 0) return null

  const stock = amount(owned[makeId(type, topTier, 'raw', grade)])
  // Crafts are whole batches: stock below one craft's worth still plans a
  // single craft — the shortfall shows up as missing rather than vanishing.
  const quantity = Math.max(1, Math.floor(stock / RECIPES[topTier].raw))

  return {
    type,
    tier: topTier,
    grade,
    targetId: makeId(type, topTier, 'refined', grade),
    quantity,
  }
}

/**
 * Stone's single plan: every grade of rock at the top tier converts into
 * plain blocks, so the output is the sum of what each grade's whole crafts
 * yield. With less than one craft of anything, plan one craft of the grade
 * closest to affording it.
 */
function stonePlan(owned) {
  let topTier = 0
  const grades = gradesFor('stone')
  for (const tier of TIERS) {
    if (grades.some((grade) => amount(owned[makeId('stone', tier, 'raw', grade)]) > 0)) {
      topTier = tier
    }
  }
  if (topTier === 0) return null

  const rawCount = RECIPES[topTier].raw
  const crafts = {}
  let blocks = 0
  for (const grade of grades) {
    const count = Math.floor(amount(owned[makeId('stone', topTier, 'raw', grade)]) / rawCount)
    crafts[grade] = count
    blocks += count * 2 ** grade
  }

  if (blocks === 0) {
    let best = 0
    for (const grade of [1, 2, 3]) {
      if (amount(owned[makeId('stone', topTier, 'raw', grade)]) > amount(owned[makeId('stone', topTier, 'raw', best)])) {
        best = grade
      }
    }
    crafts[best] = 1
    blocks = 2 ** best
  }

  return {
    type: 'stone',
    tier: topTier,
    grade: 0,
    targetId: makeId('stone', topTier, 'refined'),
    quantity: blocks,
    crafts,
  }
}

/**
 * Raw-material rows for a stone plan: the top tier's rocks (one row per
 * grade crafted), then one row per tier below. Each tier below must yield
 * exactly the same block count as the tier above consumed (the previous
 * input is 1:1 with the output for every grade), so the demand never
 * changes on the way down.
 */
function stoneRows(plan, owned) {
  const rows = []
  const { type, tier, crafts, quantity } = plan
  const push = (id, needed) => {
    const possessed = amount(owned[id])
    rows.push({ id, needed, possessed, missing: Math.max(0, needed - possessed) })
  }

  for (const grade of gradesFor('stone')) {
    const count = crafts[grade] ?? 0
    if (count > 0) push(makeId(type, tier, 'raw', grade), count * RECIPES[tier].raw)
  }

  for (let t = tier - 1; t >= 2; t--) {
    const rawCount = RECIPES[t].raw
    let remaining = quantity
    // Enchanted rocks first — more blocks per craft — but only whole crafts
    // that fit the demand, so nothing is overproduced.
    for (const grade of [3, 2, 1]) {
      if (t < 4) break // no enchanted rocks below T4
      const id = makeId(type, t, 'raw', grade)
      const stock = amount(owned[id])
      const count = Math.min(Math.floor(stock / rawCount), Math.floor(remaining / 2 ** grade))
      if (count > 0) {
        push(id, count * rawCount)
        remaining -= count * 2 ** grade
      }
    }
    // Plain rocks finish the demand exactly.
    if (remaining > 0) push(makeId(type, t, 'raw', 0), remaining * rawCount)
  }

  return rows
}

/* ------------------------------------------------------------------ *
 * Craft-max-all: refine the whole stock, and list what is still
 * missing to do it.
 * ------------------------------------------------------------------ */

const TYPE_ORDER = Object.fromEntries(TYPES.map((t, i) => [t.id, i]))
const GREST = TIERS // [2 … 8]

/**
 * Alternative bulk goal: refine *all* of the raw stock, tier by tier from the
 * top down, and show what is still missing to pull it off.
 *
 * For each tier we compute `E[t]` — the total amount of that tier's refined
 * that has to be produced — as the larger of "what this tier's own raw can
 * make" and "what the tier above needs". The tier's final output is then
 * `E[t]` minus what the tier above consumes, and the missing raw is whatever
 * the tier's own stock cannot cover. Walking `E` down the chain turns a single
 * top-tier goal into a concrete gather list: use all the T5, then all the T4
 * left over, and so on to T2.
 *
 * The plain (`.0`) chain also produces the plain T3 that every enchanted T4
 * refines from, so the enchanted grades' T4 demand is folded into the plain
 * T3 requirement. Stone is special: blocks are never enchanted, so every rock
 * grade feeds plain blocks (an enchanted rock yields ×2/×4/×8), and the
 * shortfall is reported as plain rocks.
 *
 * @param {Record<string, string|number>} owned raw amounts keyed by id
 * @returns {{ plans: Array<{type: string, tier: number, grade: number, targetId: string, quantity: number}>, rows: Array<{id: string, needed: number, possessed: number, missing: number}>}}
 */
function bulkComputeMaxAll(owned) {
  const getRaw = (type, tier, grade) => amount(owned[makeId(type, tier, 'raw', grade)])

  const plans = []
  const rows = []
  for (const { id: type } of TYPES) {
    if (type === 'stone') stoneMaxAll(type, getRaw, plans, rows)
    else nonStoneMaxAll(type, getRaw, plans, rows)
  }

  plans.sort(
    (a, b) =>
      TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.tier - b.tier || a.grade - b.grade,
  )
  return { plans, rows: sortRows(rows) }
}

/** Record a final-output plan line when the tier actually keeps some. */
function pushPlan(plans, type, tier, grade, quantity) {
  if (quantity <= 0) return
  plans.push({ type, tier, grade, targetId: makeId(type, tier, 'refined', grade), quantity })
}

/** Record a raw shortfall (only rows the user still has to gather). */
function pushMissing(rows, id, needed, possessed) {
  if (needed > possessed) rows.push({ id, needed, possessed, missing: needed - possessed })
}

/**
 * Per-tier plan + missing for one non-stone type, across every grade.
 *
 * `E[grade][tier]` is the total refined that must be produced there. It is the
 * running max of the tier's own craft capacity and everything above it needs,
 * so a tier is never asked for less than the tier above consumes. The plain
 * T3 requirement additionally absorbs every enchanted T4's bottom input.
 */
function nonStoneMaxAll(type, getRaw, plans, rows) {
  const grades = gradesFor(type)
  const cap = {} // grade -> tier -> crafts the tier's own raw affords
  for (const grade of grades) {
    cap[grade] = {}
    const tiers = grade === 0 ? GREST : GREST.filter((tier) => tier >= 4)
    for (const tier of tiers) {
      cap[grade][tier] = Math.floor(getRaw(type, tier, grade) / RECIPES[tier].raw)
    }
  }

  const E = {}
  // Enchanted grades first: their T4 demand feeds the plain T3 requirement.
  for (const grade of grades) {
    if (grade === 0) continue
    E[grade] = {}
    let above = 0
    for (const tier of [8, 7, 6, 5, 4]) {
      above = Math.max(cap[grade][tier], above)
      E[grade][tier] = above
    }
    for (const tier of [8, 7, 6, 5, 4]) {
      pushPlan(plans, type, tier, grade, E[grade][tier] - (tier === 8 ? 0 : E[grade][tier + 1]))
    }
  }

  // Plain chain.
  E[0] = {}
  let above = 0
  for (const tier of [8, 7, 6, 5, 4]) {
    above = Math.max(cap[0][tier], above)
    E[0][tier] = above
  }
  // Plain T3 must also cover every enchanted T4's bottom input.
  let d3 = E[0][4]
  for (const grade of grades) if (grade > 0) d3 += E[grade][4]
  E[0][3] = Math.max(cap[0][3], d3)
  E[0][2] = Math.max(cap[0][2], E[0][3])

  for (const tier of [8, 7, 6, 5, 4]) {
    pushPlan(plans, type, tier, 0, E[0][tier] - (tier === 8 ? 0 : E[0][tier + 1]))
  }
  pushPlan(plans, type, 3, 0, E[0][3] - d3)
  pushPlan(plans, type, 2, 0, E[0][2] - E[0][3])

  // Missing raw: what each tier needs to reach E, beyond what is owned.
  for (const grade of grades) {
    const tiers = grade === 0 ? GREST : GREST.filter((tier) => tier >= 4)
    for (const tier of tiers) {
      pushMissing(
        rows,
        makeId(type, tier, 'raw', grade),
        E[grade][tier] * RECIPES[tier].raw,
        getRaw(type, tier, grade),
      )
    }
  }
}

/**
 * Per-tier plan + missing for stone. A tier's own rocks (every grade) make
 * `cap[tier]` blocks; `E[tier]` is the running max with the tier above. The
 * block shortfall is reported as plain rocks to gather.
 */
function stoneMaxAll(type, getRaw, plans, rows) {
  const cap = {}
  for (const tier of GREST) {
    let blocks = 0
    for (const grade of gradesFor('stone')) {
      blocks += Math.floor(getRaw(type, tier, grade) / RECIPES[tier].raw) * 2 ** grade
    }
    cap[tier] = blocks
  }

  const E = {}
  let above = 0
  for (const tier of [8, 7, 6, 5, 4, 3, 2]) {
    above = Math.max(cap[tier], above)
    E[tier] = above
  }

  for (const tier of GREST) {
    pushPlan(plans, type, tier, 0, E[tier] - (tier === 8 ? 0 : E[tier + 1]))
    // Blocks the tier cannot cover from its own rocks, as plain rocks to gather.
    const shortfall = E[tier] - cap[tier]
    if (shortfall > 0) {
      pushMissing(
        rows,
        makeId(type, tier, 'raw', 0),
        getRaw(type, tier, 0) + shortfall * RECIPES[tier].raw,
        getRaw(type, tier, 0),
      )
    }
  }
}
