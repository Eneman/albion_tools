/**
 * City → Black Market flip scanner on top of the Albion Online Data Project
 * price API (https://albion-online-data.com/).
 *
 * Everything here is pure or throttled network code so check.mjs can exercise
 * the batching and profit math without touching the network.
 */

/** API hosts per game server. Europe is the default (the tool's home server). */
export const HOSTS = {
  west: 'https://west.albion-online-data.com',
  east: 'https://east.albion-online-data.com',
  europe: 'https://europe.albion-online-data.com',
}
export const DEFAULT_SERVER = 'europe'

/** Royal cities + Brecilien, the places you can buy gear to carry to the BM. */
export const CITIES = [
  'Lymhurst',
  'Martlock',
  'Thetford',
  'Bridgewatch',
  'Fort Sterling',
  'Caerleon',
  'Brecilien',
]

export const BLACK_MARKET = 'Black Market'

/** Sales tax on every sale: 4% with Premium, 8% without. No buyer fee. */
export const SALES_TAX = { premium: 0.04, normal: 0.08 }

/** The API rejects URLs of 4096+ chars with a 429, whatever the rate limit. */
const MAX_URL = 4096
/** Path + query + host overhead so batches always stay under MAX_URL. */
const URL_OVERHEAD =
  40 + // "https://europe.albion-online-data.com"
  '/api/v2/stats/prices/'.length +
  '?locations='.length +
  encodeURIComponent(BLACK_MARKET).length +
  2 + // comma + encoded "Fort%20Sterling"-class city
  16
/** 100 requests/minute allowed — space calls by 650 ms to stay clear of it. */
export const REQUEST_GAP_MS = 650
const MAX_RETRIES = 4

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Split ids into batches whose request URL stays under the API's 4096-char
 * limit. Comma-joined ids, one batch, order preserved.
 */
export function buildBatches(ids, maxUrl = MAX_URL) {
  const budget = maxUrl - URL_OVERHEAD
  const batches = []
  let current = []
  let length = 0
  for (const id of ids) {
    // +1 for the comma that joins it to the previous id.
    if (current.length && length + id.length + 1 > budget) {
      batches.push(current)
      current = []
      length = 0
    }
    current.push(id)
    length += id.length + (current.length > 1 ? 1 : 0)
  }
  if (current.length) batches.push(current)
  return batches
}

export function priceUrl(host, ids, city) {
  const locations = city ? `${encodeURIComponent(city)},${encodeURIComponent(BLACK_MARKET)}` : encodeURIComponent(BLACK_MARKET)
  return `${host}/api/v2/stats/prices/${ids.join(',')}?locations=${locations}`
}

/**
 * Fetch one batch with 429 backoff. The API answers rate limits with a
 * `RateLimit-Reset` header (epoch seconds); fall back to doubling delays
 * when it is missing.
 */
async function fetchBatch(host, ids, city) {
  let delay = 2000
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(priceUrl(host, ids, city), {
      headers: { 'Accept-Encoding': 'gzip' },
    })
    if (res.ok) return res.json()
    if (res.status !== 429 || attempt === MAX_RETRIES) {
      throw new Error(`price API responded ${res.status}`)
    }
    const reset = Number(res.headers.get('RateLimit-Reset'))
    const waitMs =
      Number.isFinite(reset) && reset > 0
        ? Math.max(reset * 1000 - Date.now(), delay)
        : delay
    await sleep(waitMs)
    delay *= 2
  }
  throw new Error('price API rate limited')
}

/**
 * Walk every batch in order, at a human pace, reporting progress after each.
 * Omitting `qualities` returns all five, so one request covers every grade.
 *
 * @param {object} opts
 * @param {string} opts.server one of HOSTS keys
 * @param {string} opts.city   the city to compare against the Black Market
 * @param {string[]} opts.ids  item ids to scan
 * @param {(done: number, total: number) => void} [opts.onProgress]
 * @returns {Promise<Array>} raw price rows for both locations
 */
export async function fetchPrices({ server, city, ids, onProgress }) {
  const host = HOSTS[server] ?? HOSTS[DEFAULT_SERVER]
  const batches = buildBatches(ids)
  const rows = []
  for (let i = 0; i < batches.length; i++) {
    rows.push(...(await fetchBatch(host, batches[i], city)))
    onProgress?.(i + 1, batches.length)
    if (i < batches.length - 1) await sleep(REQUEST_GAP_MS)
  }
  return rows
}

/**
 * Age of a price timestamp as a coarse bucket for the "updated … ago" labels.
 *
 * API dates arrive without a timezone ("2026-12-03T10:00:00"); they are UTC,
 * so a naive string is read as UTC rather than the viewer's local time.
 *
 * @param {string} [iso] API date for one of the price fields
 * @param {number} [now] epoch ms, injected by tests
 * @returns {{n: number, unit: 'now'|'min'|'h'|'d'} | null} null when unparseable
 */
export function timeAgo(iso, now = Date.now()) {
  if (typeof iso !== 'string' || !iso) return null
  const clean = iso.trim().replace(' ', 'T')
  const normalized = /(Z|[+-]\d{2}:?\d{2})$/.test(clean) ? clean : `${clean}Z`
  const then = Date.parse(normalized)
  if (!Number.isFinite(then)) return null
  const seconds = Math.max(0, (now - then) / 1000)
  if (seconds < 60) return { n: 0, unit: 'now' }
  if (seconds < 3600) return { n: Math.floor(seconds / 60), unit: 'min' }
  if (seconds < 86400) return { n: Math.floor(seconds / 3600), unit: 'h' }
  return { n: Math.floor(seconds / 86400), unit: 'd' }
}

/**
 * Profit per unit buying in the city and instant-selling into the BM's best
 * buy order, after sales tax. Null when either side has no order or the flip
 * loses money.
 *
 * profit = bm_buy_price_max × (1 − tax) − city_sell_price_min
 */
export function computeFlip(cityRow, bmRow, taxRate) {
  const buy = cityRow?.sell_price_min ?? 0
  const sell = bmRow?.buy_price_max ?? 0
  if (buy <= 0 || sell <= 0) return null
  const proceeds = sell * (1 - taxRate)
  const profit = proceeds - buy
  if (profit <= 0) return null
  return { buy, sell, tax: sell - proceeds, profit, margin: profit / buy }
}

/**
 * Every profitable trade in the scan, biggest profit first.
 *
 * One trade per (item, buy quality): the item is bought at the city's cheapest
 * listing of that quality and instant-sold into the best Black Market buy
 * order of quality ≤ the bought item's quality — a better item fills a
 * lower-quality order, but never the other way around.
 *
 * @param {Array} rows raw API rows for both locations
 * @param {string} city the city the rows were fetched for
 * @param {number} taxRate sales tax applied to the sale
 * @returns {Array<{id: string, buyQuality: number, sellQuality: number,
 *   buyDate: string|null, sellDate: string|null,
 *   buy: number, sell: number, tax: number, profit: number, margin: number}>}
 */
export function rankFlips(rows, city, taxRate) {
  const items = new Map()
  for (const row of rows) {
    let item = items.get(row.item_id)
    if (!item) {
      item = { city: new Map(), bm: new Map() }
      items.set(row.item_id, item)
    }
    const quality = Number(row.quality)
    if (row.city === BLACK_MARKET) item.bm.set(quality, row)
    else if (row.city === city) item.city.set(quality, row)
  }

  const flips = []
  for (const [id, item] of items) {
    for (const [buyQuality, cityRow] of item.city) {
      // Best order this item can fill: quality at or below its own.
      let bmRow = null
      for (let quality = 1; quality <= buyQuality; quality++) {
        const candidate = item.bm.get(quality)
        if (
          candidate?.buy_price_max > 0 &&
          (!bmRow || candidate.buy_price_max > bmRow.buy_price_max)
        ) {
          bmRow = candidate
        }
      }
      const flip = computeFlip(cityRow, bmRow, taxRate)
      if (!flip) continue
      flips.push({
        id,
        buyQuality,
        sellQuality: Number(bmRow.quality),
        buyDate: cityRow.sell_price_min_date ?? null,
        sellDate: bmRow.buy_price_max_date ?? null,
        ...flip,
      })
    }
  }
  flips.sort((a, b) => b.profit - a.profit || b.margin - a.margin)
  return flips
}

/** Item icon from the community render service (handles `@enchant` ids). */
export const iconUrl = (id) => `https://render.albiononline.com/v1/item/${id}.png`
