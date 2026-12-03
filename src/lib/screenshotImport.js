/**
 * Screenshot → bulk-stock import.
 *
 * Everything runs in the browser on the image the user picks: the inventory
 * grid in the screenshot is located, every slot's icon is matched against the
 * local raw-resource templates (`public/icons/`, same origin — no CORS, no
 * upload), and the stack size in the slot corner is read with OCR. Only raw
 * resources are recognized — the bulk grid holds nothing else, so refined
 * bars, food or gear in the chest are simply skipped.
 *
 * The pure helpers below take `ImageData`-like objects (`{ width, height,
 * data }`, RGBA) and plain rects, so the geometry and matching maths can be
 * unit-tested in Node without a DOM; the canvas/OCR glue is browser-only and
 * loaded lazily.
 */
import { TIERS, TYPES, iconOf, makeId, maxEnchantOf } from '../data/resources.js'

/** Every raw-resource id the bulk grid can hold — the matching template set. */
export const RAW_IDS = TYPES.flatMap(({ id: type }) =>
  TIERS.flatMap((tier) =>
    tier < 4
      ? [makeId(type, tier, 'raw')]
      : Array.from({ length: maxEnchantOf(type) + 1 }, (_, grade) => makeId(type, tier, 'raw', grade)),
  ),
)

/**
 * Refined ids as well: a chest holds bars and planks next to the raws, and a
 * template set that knows them lets a refined slot win its own match — and be
 * skipped — instead of being forced onto the closest raw icon. (Stone blocks
 * have no enchanted icons; those ids load the plain block and are harmless
 * duplicates, since refined matches are skipped either way.)
 */
export const REFINED_IDS = TYPES.flatMap(({ id: type }) =>
  TIERS.flatMap((tier) =>
    tier < 4
      ? [makeId(type, tier, 'refined')]
      : Array.from({ length: maxEnchantOf(type) + 1 }, (_, grade) => makeId(type, tier, 'refined', grade)),
  ),
)

/** Size both templates and screenshot crops are compared in. */
const VECTOR_SIZE = 32
/** Slot pitch the grid search accepts — Albion slots are ~54px at 1080p. */
const MIN_PITCH = 36
const MAX_PITCH = 220

/** Below this a match is not reported — empty/refined slots sit under it. */
const MIN_SCORE = 0.6
/** Early-exit a shift search once a template correlates this well. */
const EARLY_EXIT = 0.9
/** A crop this flat has no icon in it (slot background, border sliver). */
const MIN_SPREAD = 10
/** Icon art keeps this fraction of its height on both sides of a comparison. */
const TOP_CUT = 0.75
/** Distance from the background colour that counts as an icon pixel. */
const BG_DIST = 45
/** Corner-patch luminance spread at or below this = plain slot background. */
const CORNER_FLAT_STD = 8
/** Flat corner patches needed before a box can be trimmed against them. */
const MIN_FLAT_CORNERS = 2
/** Rows this close to the densest row form the icon band. */
const BAND_ROW_FRAC = 0.6
/** Rows this dense inside the band are icon rows (digits are sparser). */
const BAND_DENSE_FRAC = 0.75
/** Structure below this share of the box → fall back to a plain inset. */
const MIN_STRUCTURE = 0.4
/** Fallback crop inset when no icon structure is found. */
const BOX_INSET = 0.06

const luminance = (data, p) => 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]

/* ------------------------------------------------------------------ *
 * Vectors and correlation
 * ------------------------------------------------------------------ */

/**
 * A region of an image as a mean-free, unit-length RGB vector — the shape
 * both templates and cells are compared in. Three channels keep the tint
 * (grayscale merges a warm slot background with dark icon art), sampling is
 * nearest-neighbour so local template PNGs and screenshot crops go through
 * the identical resampling path, and alpha weights every channel, which
 * flattens a template's transparent background to black. One shared mean
 * over all three channels is what the calibration was measured with.
 */
export function normalizeRgb(img, x, y, w, h, outW = VECTOR_SIZE, outH = VECTOR_SIZE) {
  const out = new Float32Array(outW * outH * 3)
  const { width, height, data } = img
  // Rects can be fractional — snap to whole pixels before any data access,
  // or every sample would read `undefined` and poison the vector with NaN.
  const x0 = Math.max(0, Math.floor(x))
  const y0 = Math.max(0, Math.floor(y))
  const rw = Math.max(1, Math.floor(w))
  const rh = Math.max(1, Math.floor(h))
  let sum = 0
  for (let c = 0; c < 3; c++) {
    for (let j = 0; j < outH; j++) {
      const sy = Math.min(rh - 1, Math.floor(((j + 0.5) * rh) / outH))
      const py = Math.min(height - 1, y0 + sy)
      const row = py * width
      for (let i = 0; i < outW; i++) {
        const sx = Math.min(rw - 1, Math.floor(((i + 0.5) * rw) / outW))
        const px = Math.min(width - 1, x0 + sx)
        const p = (row + px) * 4
        const v = data[p + c] * (data[p + 3] / 255)
        out[(c * outH + j) * outW + i] = v
        sum += v
      }
    }
  }
  const mean = sum / out.length
  let norm = 0
  for (let k = 0; k < out.length; k++) {
    out[k] -= mean
    norm += out[k] * out[k]
  }
  norm = Math.sqrt(norm)
  if (norm > 1e-6) for (let k = 0; k < out.length; k++) out[k] /= norm
  else out.fill(0)
  return out
}

/** Normalized cross-correlation of two unit vectors: 1 = identical. */
export function ncc(a, b) {
  let s = 0
  for (let k = 0; k < a.length; k++) s += a[k] * b[k]
  return s
}

/** Bounding box of the non-transparent pixels — the art inside the card. */
function alphaBbox(img) {
  const { width: w, height: h, data } = img
  let minx = w
  let miny = h
  let maxx = -1
  let maxy = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 16) {
        if (x < minx) minx = x
        if (x > maxx) maxx = x
        if (y < miny) miny = y
        if (y > maxy) maxy = y
      }
    }
  }
  if (maxx < 0) return { x: 0, y: 0, w, h }
  return { x: minx, y: miny, w: maxx - minx + 1, h: maxy - miny + 1 }
}

/**
 * An icon file as a comparison vector: crop to the art first (the card's
 * transparent margin would otherwise dilute every score), then keep the top
 * of it — cells lose their own bottom to the stack-number corner — and
 * sample. Cells go through the same cut in `matchRegion`, so the two sides
 * stay comparable.
 */
export function iconTemplate(img, size = VECTOR_SIZE) {
  const bb = alphaBbox(img)
  const h = Math.max(8, Math.round(bb.h * TOP_CUT))
  return normalizeRgb(img, bb.x, bb.y, bb.w, h, size, size)
}

/* ------------------------------------------------------------------ *
 * Grid detection
 * ------------------------------------------------------------------ */

/** Mean absolute luminance step per column (axis 'x') or row (axis 'y'). */
function edgeProjection(img, axis) {
  const { width: w, height: h, data } = img
  const n = axis === 'x' ? w : h
  const out = new Float32Array(n)
  if (axis === 'x') {
    for (let y = 0; y < h; y++) {
      const row = y * w
      let prev = luminance(data, row * 4)
      for (let x = 1; x < w; x++) {
        const cur = luminance(data, (row + x) * 4)
        out[x] += Math.abs(cur - prev)
        prev = cur
      }
    }
    for (let x = 0; x < n; x++) out[x] /= h
  } else {
    for (let x = 0; x < w; x++) {
      let prev = luminance(data, x * 4)
      for (let y = 1; y < h; y++) {
        const cur = luminance(data, (y * w + x) * 4)
        out[y] += Math.abs(cur - prev)
        prev = cur
      }
    }
    for (let y = 0; y < n; y++) out[y] /= w
  }
  return out
}

/** Box-smoothed copy (radius `r`) — used for group weights, where averaging
 * out the pixel-level noise matters; peak detection deliberately does NOT
 * use it (see `latticeAxis`). */
function smooth(p, r) {
  const out = new Float32Array(p.length)
  for (let i = 0; i < p.length; i++) {
    let s = 0
    let c = 0
    for (let k = -r; k <= r; k++) {
      const j = i + k
      if (j >= 0 && j < p.length) {
        s += p[j]
        c++
      }
    }
    out[i] = s / c
  }
  return out
}

/**
 * Dominant lattice period from peak positions, or 0 when nothing is
 * periodic enough.
 *
 * Histograms the distances between every pair of projection peaks: a true
 * period `N` collects a vote from every neighbouring peak pair, while `2N`
 * only collects votes from pairs that skip a peak — so the fundamental
 * always outvotes its harmonics, even when some peaks (icon detail, say)
 * only align every other row. Votes land in a ±2 bin to absorb a pixel of
 * rounding. This is deliberately used instead of autocorrelating the raw
 * signal: differing per-cell icons decorrelate the signal at the true pitch.
 */
function dominantPeriod(peaks, minLag, maxLag) {
  // Exact distances between all peak pairs (peaks are sorted, so the inner
  // loop can stop as soon as the distance leaves the range).
  const hist = new Float64Array(maxLag + 1)
  for (let i = 0; i < peaks.length; i++) {
    for (let j = i + 1; j < peaks.length; j++) {
      const d = peaks[j] - peaks[i]
      if (d > maxLag) break
      if (d < minLag) continue
      hist[d] += 1
    }
  }
  // Best ±2 window of exact distances: the period collects a vote from
  // every neighbouring peak pair, its harmonics only from pairs that skip a
  // peak, so the fundamental wins even when some peaks align only every
  // other row.
  let bestLag = 0
  let bestCount = 2 // fewer than three agreeing pairs is not a lattice
  for (let lag = minLag; lag <= maxLag; lag++) {
    let count = 0
    for (let k = -2; k <= 2; k++) count += hist[lag + k] ?? 0
    if (count > bestCount) {
      bestCount = count
      bestLag = lag
    }
  }
  if (!bestLag) return 0

  // Refine to the exact mode inside the winning window — neighbouring lags
  // all read the same windowed count and would tie, so the plain winner
  // could sit a pixel off the true pitch. Ties break toward that winner.
  let refined = bestLag
  let refinedCount = -1
  for (let d = bestLag - 2; d <= bestLag + 2; d++) {
    if (d < minLag || d > maxLag) continue
    const c = hist[d]
    if (c > refinedCount || (c === refinedCount && Math.abs(d - bestLag) < Math.abs(refined - bestLag))) {
      refinedCount = c
      refined = d
    }
  }
  return refined
}

/**
 * One axis of the lattice: pitch plus the strongest phase groups.
 *
 * A phase group is an offset `mod pitch` where projection peaks pile up —
 * slot borders and icon detail each form their own group. Which group sits
 * "on" the slots is not decidable from the projection alone (a strong icon
 * edge can outweigh a slot border), so every strong group is reported as a
 * candidate and the caller validates them against actual icon matches.
 *
 * @returns {{ pitch: number, groups: Array<{ origin: number, weight: number }> } | null}
 */
function latticeAxis(proj) {
  const s = smooth(proj, 2)
  let mean = 0
  for (let i = 0; i < proj.length; i++) mean += proj[i]
  mean /= proj.length
  let variance = 0
  for (let i = 0; i < proj.length; i++) variance += (proj[i] - mean) ** 2
  const std = Math.sqrt(variance / proj.length)
  if (std < 1e-6) return null

  // Peaks come from the RAW projection: box smoothing divides each narrow
  // edge by its width, which drops a low-contrast but perfectly regular
  // slot border (Δ ≈ 18 over the whole column → ≈ 3.6 after smoothing)
  // below the threshold while a bright stack digit survives — and the
  // lattice then hangs on digit detail instead of the slots. Fragmentation
  // of antialiased edges is harmless: pairs a few pixels apart fall below
  // the minimum lag and never vote.
  const peaks = []
  for (let i = 2; i < proj.length - 2; i++) {
    if (proj[i] >= proj[i - 1] && proj[i] > proj[i + 1] && proj[i] > mean + 0.5 * std) peaks.push(i)
  }
  if (peaks.length < 4) return null

  const pitch = dominantPeriod(peaks, MIN_PITCH, MAX_PITCH)
  if (!pitch) return null

  // Fold the peaks onto one period, then greedily take distinct groups
  // (≥4px apart, so one peak's shoulder is not reported as its own group).
  // Ranking is by HOW MANY SLOTS contribute a peak at that offset, not by
  // amplitude: a slot border fires in every column (6/6 here) while a
  // bright icon edge fires in only the few slots whose art happens to have
  // one — and amplitude then breaks the ties. Amplitude-only ranking put
  // icon detail in front of the true phase and every combo framed the icons
  // halfway, which no shift search could repair.
  const bins = new Float64Array(pitch)
  const hits = new Int32Array(pitch)
  for (const pos of peaks) {
    bins[pos % pitch] += s[pos]
    hits[pos % pitch]++
  }
  const order = [...Array(pitch).keys()]
    .map((offset) => ({ offset, weight: bins[offset], hits: hits[offset] }))
    .sort((a, b) => b.hits - a.hits || b.weight - a.weight)
  const groups = []
  for (const cand of order) {
    if (cand.hits <= 0) break
    if (groups.some((g) => Math.abs(g.origin - cand.offset) < 4)) continue
    groups.push({ origin: cand.offset, weight: cand.weight, hits: cand.hits })
    if (groups.length >= PHASE_GROUPS) break
  }
  if (groups.length === 0) return null
  return { pitch, groups }
}

/** Lattice candidates for both axes, or null when no grid is plausible. */
export function latticeCandidates(img) {
  const x = latticeAxis(edgeProjection(img, 'x'))
  const y = latticeAxis(edgeProjection(img, 'y'))
  if (!x || !y) return null
  return { x, y }
}

/** Boxes of one lattice (origin + k·pitch on each axis). */
function latticeCells(img, xOrigin, xPitch, yOrigin, yPitch) {
  const cells = []
  for (let y = yOrigin; y + yPitch <= img.height; y += yPitch) {
    for (let x = xOrigin; x + xPitch <= img.width; x += xPitch) {
      cells.push({ x, y, w: xPitch, h: yPitch })
    }
  }
  return cells
}

/** Shift offsets used to absorb a box that sits off the actual slot —
 * nearest first, since a box that is already right should not pay for the
 * rest of the search. */
export function shiftsFor(rect) {
  const d = Math.max(2, Math.round(Math.min(rect.w, rect.h) * 0.15))
  const half = Math.round(d / 2)
  return [0, -half, half, -d, d]
}

/** Shifts used while validating a lattice's phase: coarse (step 2) to keep
 * the search cheap, wide enough to absorb the edge-smoothing bias. */
const VALIDATE_SHIFTS = [-4, -2, 0, 2, 4]

/** Average best-match score over a sample of cells — how well a lattice fits.
 *
 * Empty slots are skipped, not scored: a chest is mostly empty, so counting
 * them as -1 measures occupancy instead of fit and hands the win to a phase
 * whose boxes straddle icon edges (every box then "finds" something, at a
 * middling score) over the phase that actually frames the icons. A lone
 * content cell still counts — a nearly empty chest has only one — but a
 * sample with no confident hit cannot vouch for a phase and scores -1. */
function validateCells(img, cells, templates) {
  const step = Math.max(1, Math.floor(cells.length / 8))
  let sum = 0
  let confident = 0
  let structured = 0
  let n = 0
  for (let i = 0; i < cells.length && n < 8; i += step) {
    const hit = matchRegion(img, cells[i], templates, { shifts: VALIDATE_SHIFTS, minScore: -Infinity })
    n++
    if (!hit) continue
    sum += hit.score
    structured++
    if (hit.score >= 0.7) confident++
  }
  const avg = structured >= 2 ? sum / structured : structured === 1 && confident === 1 ? sum : -1
  return { avg, confident, structured }
}

/**
 * Snap a chosen lattice onto the actual slots.
 *
 * Box smoothing puts every lattice peak a couple of pixels inside the edge
 * it detected, and all boxes share that bias — so one small global offset
 * aligns the whole grid. A step-1 search over a sample of cells finds it.
 */
function refinePhase(img, cells, templates) {
  const step = Math.max(1, Math.floor(cells.length / 8))
  const sample = []
  for (let i = 0; i < cells.length && sample.length < 8; i += step) sample.push(cells[i])

  const score = (dx, dy) => {
    let sum = 0
    let n = 0
    for (const c of sample) {
      const x = c.x + dx
      const y = c.y + dy
      if (x < 0 || y < 0 || x + c.w > img.width || y + c.h > img.height) continue
      const hit = matchRegion(img, { x, y, w: c.w, h: c.h }, templates, { shifts: [0], minScore: -Infinity })
      if (!hit) continue // empty slots say nothing about the fit — skip, don't score -1
      sum += hit.score
      n++
    }
    return n ? sum / n : -Infinity
  }

  // (0,0) is the baseline and only a strictly better offset moves the grid.
  // Scanning from -3 with ties kept would otherwise drag every flat-fitting
  // grid to (-3,-3): the boxes then hang above-left of the slots, and the
  // stack-number crop shears the digits' bottoms off ("567" → "7").
  let best = { dx: 0, dy: 0, avg: score(0, 0) }
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (dx === 0 && dy === 0) continue
      const avg = score(dx, dy)
      if (avg > best.avg) best = { dx, dy, avg }
    }
  }
  if (best.dx === 0 && best.dy === 0) return cells
  return cells.map((c) => ({ ...c, x: c.x + best.dx, y: c.y + best.dy }))
}

/** How many phase combos a lattice may try before giving up (cost cap). */
const MAX_PHASE_TRIES = 18
/** Phase groups reported per axis (slot border, icon edges, …). */
const PHASE_GROUPS = 4
/** Sanity cap: no real chest screenshot shows more slots than this. */
const MAX_CELLS = 700

/**
 * Locate the inventory grid in a screenshot: `[{ x, y, w, h }]`, one box per
 * lattice slot (empty when no plausible lattice exists).
 *
 * Pitch comes from the projection's periodicity, but the phase (which
 * offset the boxes sit at) is ambiguous — so with `templates` the strongest
 * phase combinations are each validated against real icon matches and the
 * best-scoring one wins. Boxes may still sit a few pixels off the slot;
 * callers run a shift search per cell to absorb that.
 *
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} img
 * @param {Array<{ id: string, vec: Float32Array }>} [templates]
 */
export function detectCells(img, templates = null) {
  const cand = latticeCandidates(img)
  if (!cand) return []

  const combos = []
  for (const xg of cand.x.groups) {
    for (const yg of cand.y.groups) {
      // Phase pairs rank by how many slots on each axis vouch for the offset
      // (a border hit in every column × a border hit in every row) before
      // amplitude, so the true slot phase is validated first.
      combos.push({ xg, yg, hits: xg.hits * yg.hits, weight: xg.weight * yg.weight })
    }
  }
  combos.sort((a, b) => b.hits - a.hits || b.weight - a.weight)

  const build = (c) => latticeCells(img, c.xg.origin, cand.x.pitch, c.yg.origin, cand.y.pitch)
  if (!templates) return build(combos[0])

  let best = null
  for (const combo of combos.slice(0, MAX_PHASE_TRIES)) {
    const cells = build(combo)
    if (cells.length === 0 || cells.length > MAX_CELLS) continue
    const { avg } = validateCells(img, cells, templates)
    if (!best || avg > best.avg) best = { cells, avg }
    // Several phases comfortably exceed 0.7 — every box that *contains* the
    // slots frames the icons well enough — so stopping there froze whichever
    // such phase the hit ordering put first. Only a near-perfect fit is safe
    // to stop on; otherwise the whole shortlist is compared.
    if (avg >= 0.85) break
  }
  if (!best || best.cells.length > MAX_CELLS) return []
  return refinePhase(img, best.cells, templates)
}

/* ------------------------------------------------------------------ *
 * Icon matching
 * ------------------------------------------------------------------ */

/**
 * The icon inside one lattice box, as a rect relative to the box.
 *
 * The slot background is estimated from the box's corner patches — only the
 * patches that are internally flat count, and their median is the colour —
 * then pixels far from it are icon pixels. The icon's box falls out of the
 * row profile: the widest run of icon rows is the band, and only rows that
 * are dense inside it count, so the stack-number digits (too sparse per row
 * to qualify) never extend it. Boxes whose corners are all content — a
 * phase that landed on neighbouring art — have no background to trim
 * against and stay whole; boxes with no structure at all fall back to a
 * plain inset.
 */
function bandBbox(img, bx, by, bw, bh) {
  const { width: W, data } = img
  const at = (x, y) => ((by + y) * W + bx + x) * 4

  // Corner patches: mean colour, plus luminance spread (flat = background).
  const patch = Math.max(4, Math.round(Math.min(bw, bh) * 0.1))
  const corners = []
  for (const [cx, cy] of [[0, 0], [bw - patch, 0], [0, bh - patch], [bw - patch, bh - patch]]) {
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    let lumSum = 0
    let lumSq = 0
    for (let y = cy; y < cy + patch; y++) {
      for (let x = cx; x < cx + patch; x++) {
        const p = at(x, y)
        r += data[p]
        g += data[p + 1]
        b += data[p + 2]
        n++
        const l = luminance(data, p)
        lumSum += l
        lumSq += l * l
      }
    }
    const mean = lumSum / n
    const std = Math.sqrt(Math.max(0, lumSq / n - mean * mean))
    corners.push({ r: r / n, g: g / n, b: b / n, std })
  }
  const bgCorners = corners.filter((c) => c.std <= CORNER_FLAT_STD)
  if (bgCorners.length < MIN_FLAT_CORNERS) return { x0: 0, y0: 0, w: bw, h: bh }
  const med = (key) => {
    const v = bgCorners.map((c) => c[key]).sort((a, b2) => a - b2)
    const m = v.length >> 1
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
  }
  const r0 = med('r')
  const g0 = med('g')
  const b0 = med('b')

  const mask = new Uint8Array(bw * bh)
  const rowCount = new Int32Array(bh)
  const rowMin = new Int32Array(bh).fill(-1)
  const rowMax = new Int32Array(bh).fill(-1)
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const p = at(x, y)
      const dr = data[p] - r0
      const dg = data[p + 1] - g0
      const db = data[p + 2] - b0
      if (Math.sqrt(dr * dr + dg * dg + db * db) > BG_DIST) {
        mask[y * bw + x] = 1
        rowCount[y]++
        if (rowMin[y] < 0) rowMin[y] = x
        rowMax[y] = x
      }
    }
  }
  const inset = () => {
    const ix = Math.round(bw * BOX_INSET)
    const iy = Math.round(bh * BOX_INSET)
    return { x0: ix, y0: iy, w: bw - 2 * ix, h: bh - 2 * iy }
  }
  let maxR = 0
  for (let y = 0; y < bh; y++) if (rowCount[y] > maxR) maxR = rowCount[y]
  if (maxR < bh * MIN_STRUCTURE) return inset()

  const band = []
  for (let y = 0; y < bh; y++) if (rowCount[y] >= maxR * BAND_ROW_FRAC) band.push(y)
  const mins = band.map((y) => rowMin[y]).sort((a, b2) => a - b2)
  const maxs = band.map((y) => rowMax[y]).sort((a, b2) => a - b2)
  const mid = mins.length >> 1
  const bandX0 = mins[mid]
  const bandX1 = maxs[mid]
  const bandW = bandX1 - bandX0 + 1
  if (bandW < bw * MIN_STRUCTURE) return inset()

  const limit = bandW * BAND_DENSE_FRAC
  let miny = -1
  let maxy = -1
  const lo = []
  const hi = []
  for (let y = 0; y < bh; y++) {
    let cnt = 0
    let first = -1
    let last = -1
    for (let x = bandX0; x <= bandX1; x++) {
      if (mask[y * bw + x]) {
        cnt++
        if (first < 0) first = x
        last = x
      }
    }
    if (cnt < limit) continue
    if (miny < 0) miny = y
    maxy = y
    lo.push(first)
    hi.push(last)
  }
  if (miny < 0) return inset()
  lo.sort((a, b2) => a - b2)
  hi.sort((a, b2) => a - b2)
  const m2 = lo.length >> 1
  const x0 = lo[m2]
  const x1 = hi[m2]
  // The crop spans the dense rows' own first/last mask pixels — both are
  // inside the box already, so no extra clamping: an icon sitting off-centre
  // (a phase anchored to its bottom-right corner, say) must keep its full
  // width, not be halved by a symmetry rule.
  const w = x1 - x0 + 1
  const h = maxy - miny + 1
  if (w < bw * MIN_STRUCTURE || h < bh * MIN_STRUCTURE) return inset()
  return { x0, y0: miny, w, h }
}

/**
 * Mean per-channel spatial spread of a rect (0–255): flat slot background
 * scores ~0, icon art 50+. This is what actually separates an empty slot
 * from an item — colour correlation alone cannot, because a warm background
 * still correlates with dark templates.
 */
function spreadOf(img, x, y, w, h) {
  const { width: W, data } = img
  let acc = 0
  for (let c = 0; c < 3; c++) {
    let sum = 0
    let sumSq = 0
    let n = 0
    for (let j = 0; j < h; j++) {
      const row = (y + j) * W
      for (let i = 0; i < w; i++) {
        const p = (row + x + i) * 4
        const v = data[p + c] * (data[p + 3] / 255)
        sum += v
        sumSq += v * v
        n++
      }
    }
    const mean = sum / n
    acc += Math.max(0, sumSq / n - mean * mean)
  }
  return Math.sqrt(acc / 3)
}

/**
 * Best template for a region, or null below `minScore`. `shifts` retries
 * the region at each x/y offset combination and keeps the best score, which
 * absorbs a lattice box that sits a few pixels off the actual slot.
 *
 * Every attempt trims the box down to its icon first (`bandBbox`), drops
 * crops with no structure in them (slot background), and cuts the bottom —
 * the stack-number corner — so a cell always goes through the same
 * geometry as the templates in `iconTemplate`.
 *
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} img
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {Array<{ id: string, vec: Float32Array, raw?: boolean }>} templates
 */
export function matchRegion(
  img,
  rect,
  templates,
  { minScore = MIN_SCORE, shifts = [0], earlyExit = EARLY_EXIT } = {},
) {
  let best = null
  for (const dx of shifts) {
    for (const dy of shifts) {
      const x = Math.floor(rect.x + dx)
      const y = Math.floor(rect.y + dy)
      const w = Math.floor(rect.w)
      const h = Math.floor(rect.h)
      if (x < 0 || y < 0 || x + w > img.width || y + h > img.height) continue
      const box = bandBbox(img, x, y, w, h)
      if (spreadOf(img, x + box.x0, y + box.y0, box.w, box.h) < MIN_SPREAD) continue
      const cutH = Math.max(8, Math.round(box.h * TOP_CUT))
      const vec = normalizeRgb(img, x + box.x0, y + box.y0, box.w, cutH)
      for (const t of templates) {
        const score = ncc(vec, t.vec)
        if (!best || score > best.score) best = { id: t.id, score, raw: t.raw }
      }
      // Confident and above any plausible threshold — stop shifting.
      if (best && best.score >= earlyExit && minScore <= earlyExit) return best
    }
  }
  return best && best.score >= minScore ? best : null
}

/* ------------------------------------------------------------------ *
 * Quantities and stock merging
 * ------------------------------------------------------------------ */

/** OCR text → integer stack size, or null when it holds no digits. */
export function quantityFromText(text) {
  const digits = String(text).replace(/[^0-9]/g, '')
  return digits ? parseInt(digits, 10) : null
}

/** One entry per resource id — the same resource in several slots is summed. */
export function mergeStacks(stacks) {
  const byId = new Map()
  for (const s of stacks) {
    if (!s || !s.id || !(s.quantity > 0)) continue
    byId.set(s.id, (byId.get(s.id) ?? 0) + s.quantity)
  }
  return [...byId].map(([id, quantity]) => ({ id, quantity }))
}

/**
 * Add detected stacks onto the grid's current values: the import never
 * overwrites what is already typed in, and repeated imports accumulate.
 */
export function mergeStock(existing, stacks) {
  const out = { ...existing }
  for (const { id, quantity } of mergeStacks(stacks)) {
    const current = /^\d+$/.test(String(out[id] ?? '').trim()) ? parseInt(out[id], 10) : 0
    out[id] = String(current + quantity)
  }
  return out
}

/* ------------------------------------------------------------------ *
 * Browser glue: image decoding, template loading, OCR
 * ------------------------------------------------------------------ */

/** Decode an uploaded file into full-resolution RGBA pixel data. */
export async function fileToImageData(file) {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('canvas-unavailable')
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close?.()
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`icon failed: ${src}`))
    img.src = src
  })
}

let templateCache = null

/**
 * The matching template set — every raw *and* refined resource icon — as
 * comparison vectors, loaded once. Icons keep their native 64×64 size in
 * the canvas; `iconTemplate` crops them to the art and cuts them the same
 * way cells are cut, so both sides of a comparison share one geometry.
 */
export async function loadTemplates(size = VECTOR_SIZE) {
  if (templateCache) return templateCache
  const templates = []
  for (const [ids, raw] of [[RAW_IDS, true], [REFINED_IDS, false]]) {
    for (const id of ids) {
      try {
        const img = await loadImage(iconOf(id))
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth || 64
        canvas.height = img.naturalHeight || 64
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) continue
        ctx.drawImage(img, 0, 0)
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
        templates.push({ id, raw, vec: iconTemplate(data, size) })
      } catch {
        // a missing icon only means that id can never be matched
      }
    }
  }
  templateCache = templates
  return templateCache
}

/**
 * The stack-size corner of a slot as standalone RGBA data: bottom-right of
 * the cell, copied out of the screenshot so it can be inverted and upscaled
 * for OCR without touching the original.
 */
function numberRegion(img, rect) {
  // Bottom half of the box, full width. Stack numbers sit in the slot's
  // bottom-right but can span the slot entirely (six digits), and their
  // vertical position inside the box depends on the lattice phase — a box
  // starting above the slot carries them lower — so anything narrower or
  // higher shears leading digits or their tops off ("1234" → "234").
  // The box never reaches the neighbouring slot (pitch = slot + gap), so
  // the full bottom half stays inside this cell's own content.
  const x = rect.x
  const y = rect.y + Math.round(rect.h * 0.5)
  const w = rect.w
  const h = rect.h - Math.round(rect.h * 0.5)
  if (x < 0 || y < 0 || x + w > img.width || y + h > img.height || w < 4 || h < 4) return null
  const out = new Uint8ClampedArray(w * h * 4)
  let dark = 0
  for (let row = 0; row < h; row++) {
    const src = ((y + row) * img.width + x) * 4
    out.set(img.data.subarray(src, src + w * 4), row * w * 4)
    for (let col = 0; col < w; col++) dark += luminance(out, (row * w + col) * 4)
  }
  // Stack numbers are light-on-dark; OCR wants dark-on-light.
  if (dark / (w * h) < 128) {
    for (let p = 0; p < out.length; p += 4) {
      out[p] = 255 - out[p]
      out[p + 1] = 255 - out[p + 1]
      out[p + 2] = 255 - out[p + 2]
    }
  }
  return { width: w, height: h, data: out }
}

/** Crop → inverted → nearest-neighbour ×3 canvas, ready for `recognize`. */
function numberCanvas(region) {
  const src = document.createElement('canvas')
  src.width = region.width
  src.height = region.height
  src.getContext('2d').putImageData(new ImageData(region.data, region.width, region.height), 0, 0)
  const scale = 3
  const out = document.createElement('canvas')
  out.width = region.width * scale
  out.height = region.height * scale
  const ctx = out.getContext('2d')
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(src, 0, 0, out.width, out.height)
  return out
}

async function createOcr() {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  await worker.setParameters({ tessedit_char_whitelist: '0123456789' })
  return worker
}

/**
 * Read a chest screenshot and return the raw-resource stacks it shows:
 * `[{ id, quantity }]` with several slots of one resource summed.
 *
 * Throws `Error` with a machine-readable `message` when nothing can be read:
 * `'no-grid'` (no item lattice found) or `'no-resources'` (grid found but no
 * raw-resource icon recognized).
 *
 * @param {File|Blob} file
 * @param {{ onStage?: (stage: 'reading'|'grid'|'match'|'numbers'|'done') => void }} [opts]
 */
export async function importFromScreenshot(file, { onStage = () => {} } = {}) {
  const diag =
    typeof window !== 'undefined' && window.__importDebug ? { cellSample: [], matchSample: [] } : null

  onStage('reading')
  const img = await fileToImageData(file)

  // Templates first: grid detection validates its phase candidates against
  // real icon matches, so it needs them to pick the right lattice.
  onStage('grid')
  const templates = await loadTemplates()
  const cells = detectCells(img, templates)
  if (diag) diag.cellSample = cells.slice(0, 6)
  if (cells.length === 0) {
    if (diag) window.__importDebugOut = diag
    throw new Error('no-grid')
  }

  onStage('match')
  const matched = []
  let skipped = 0
  for (const rect of cells) {
    const best = matchRegion(img, rect, templates, { shifts: shiftsFor(rect) })
    if (diag && diag.matchSample.length < 10) {
      diag.matchSample.push({ rect, id: best?.id, score: best?.score })
    }
    // A refined item that matched its own template is correctly recognized —
    // and correctly dropped: the bulk grid only holds raw resources.
    if (best && !best.raw) skipped++
    else if (best) matched.push({ rect, ...best })
  }
  if (diag) {
    diag.templates = templates.length
    diag.matched = matched.length
    diag.skippedRefined = skipped
    window.__importDebugOut = diag
  }
  if (matched.length === 0) throw new Error('no-resources')

  onStage('numbers')
  const ocr = await createOcr()
  try {
    for (const m of matched) {
      const region = numberRegion(img, m.rect)
      if (!region) {
        m.quantity = 1
        continue
      }
      const { data } = await ocr.recognize(numberCanvas(region))
      // No visible number means a single unit — or an unreadable one; the
      // review list shows every value for the user to correct before applying.
      m.quantity = quantityFromText(data.text) ?? 1
    }
  } finally {
    await ocr.terminate()
  }

  onStage('done')
  return mergeStacks(matched.map(({ id, quantity }) => ({ id, quantity })))
}
