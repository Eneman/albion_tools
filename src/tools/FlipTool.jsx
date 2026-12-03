import { useMemo, useState } from 'react'
import BrandGlyph from '../components/BrandGlyph.jsx'
import { formatNumber } from '../lib/calculate.js'
import {
  CITIES,
  DEFAULT_SERVER,
  SALES_TAX,
  fetchPrices,
  iconUrl,
  rankFlips,
  timeAgo,
} from '../lib/market.js'
import { MARKET_ITEMS } from '../data/marketItems.js'
import { useI18n } from '../i18n.jsx'

const STORAGE_KEY = 'albion-tools:flip:v1'

/** The six categories the Black Market buys, in display order. */
const CATEGORIES = ['weapons', 'armor', 'offhands', 'capes', 'bags', 'tools']

const BY_CATEGORY = Object.fromEntries(CATEGORIES.map((cat) => [cat, []]))
for (const row of MARKET_ITEMS) BY_CATEGORY[row[3]].push(row)

const NAME_BY_ID = new Map(MARKET_ITEMS.map((row) => [row[0], row]))

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

const INITIAL = loadState()
const INITIAL_CATS = CATEGORIES.filter((cat) => INITIAL.cats?.includes(cat) ?? true)
const INITIAL_SERVER = ['west', 'east', 'europe'].includes(INITIAL.server) ? INITIAL.server : DEFAULT_SERVER
const INITIAL_CITY = CITIES.includes(INITIAL.city) ? INITIAL.city : CITIES[0]
const INITIAL_PREMIUM = INITIAL.premium !== false

/**
 * The flip scanner: pick your server, your city and the item categories to
 * check, and it lists every trade worth buying here and instant-selling to
 * the Black Market, sales tax already deducted. Each trade is a card showing
 * what quality you buy and which Black Market order it can fill.
 *
 * Prices come from the Albion Online Data Project; nothing leaves the browser.
 */
export default function FlipTool() {
  const { t, lang } = useI18n()
  const [server, setServer] = useState(INITIAL_SERVER)
  const [city, setCity] = useState(INITIAL_CITY)
  const [premium, setPremium] = useState(INITIAL_PREMIUM)
  const [cats, setCats] = useState(INITIAL_CATS)
  const [status, setStatus] = useState('idle') // idle | scanning | done | error
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [flips, setFlips] = useState([])
  const [scannedAt, setScannedAt] = useState(0)
  const [error, setError] = useState(null)

  const ids = useMemo(() => cats.flatMap((cat) => BY_CATEGORY[cat].map((row) => row[0])), [cats])
  const taxRate = premium ? SALES_TAX.premium : SALES_TAX.normal

  const persist = (patch) => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...loadState(), server, city, premium, cats, ...patch }),
      )
    } catch {
      // storage unavailable (private mode) — choices still apply for this session
    }
  }

  const toggleCat = (cat) => {
    const next = cats.includes(cat) ? cats.filter((c) => c !== cat) : [...cats, cat]
    setCats(next)
    persist({ cats: next })
  }

  const scan = async () => {
    if (!ids.length) return
    setStatus('scanning')
    setError(null)
    setProgress({ done: 0, total: 0 })
    try {
      const rows = await fetchPrices({
        server,
        city,
        ids,
        onProgress: (done, total) => setProgress({ done, total }),
      })
      setFlips(rankFlips(rows, city, taxRate))
      setScannedAt(Date.now())
      setStatus('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }

  /** "12 min ago" for one price's timestamp, frozen at scan time. */
  const agoLabel = (iso) => {
    const ago = timeAgo(iso, scannedAt)
    if (!ago) return null
    return ago.unit === 'now' ? t('ago_now') : t(`ago_${ago.unit}`, { n: ago.n })
  }

  const done = status === 'done'

  return (
    <div className="tool">
      <section className="panel">
        <div className="flip-controls">
          <div className="field">
            <label className="field-label" htmlFor="flip-server">
              {t('flipServer')}
            </label>
            <span className="select-wrap">
              <select
                id="flip-server"
                className="text-input select-input"
                value={server}
                disabled={status === 'scanning'}
                onChange={(e) => {
                  setServer(e.target.value)
                  persist({ server: e.target.value })
                }}
              >
                <option value="west">{t('serverWest')}</option>
                <option value="east">{t('serverEast')}</option>
                <option value="europe">{t('serverEurope')}</option>
              </select>
              <span className="select-caret" aria-hidden="true" />
            </span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="flip-city">
              {t('flipCity')}
            </label>
            <span className="select-wrap">
              <select
                id="flip-city"
                className="text-input select-input"
                value={city}
                disabled={status === 'scanning'}
                onChange={(e) => {
                  setCity(e.target.value)
                  persist({ city: e.target.value })
                }}
              >
                {CITIES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <span className="select-caret" aria-hidden="true" />
            </span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="flip-premium">
              {t('flipTaxLabel')}
            </label>
            <span className="select-wrap">
              <select
                id="flip-premium"
                className="text-input select-input"
                value={premium ? 'premium' : 'normal'}
                disabled={status === 'scanning'}
                onChange={(e) => {
                  const next = e.target.value === 'premium'
                  setPremium(next)
                  persist({ premium: next })
                }}
              >
                <option value="premium">{t('taxPremium')}</option>
                <option value="normal">{t('taxNormal')}</option>
              </select>
              <span className="select-caret" aria-hidden="true" />
            </span>
          </div>

          <button
            type="button"
            className="btn-primary flip-scan"
            onClick={scan}
            disabled={status === 'scanning' || !ids.length}
          >
            {status === 'scanning'
              ? t('flipScanning', { done: progress.done, total: progress.total })
              : t('flipScan')}
          </button>
        </div>

        <fieldset className="flip-cats">
          <legend className="field-label">{t('flipCategories')}</legend>
          {CATEGORIES.map((cat) => (
            <label key={cat} className="flip-cat">
              <input
                type="checkbox"
                checked={cats.includes(cat)}
                disabled={status === 'scanning'}
                onChange={() => toggleCat(cat)}
              />
              {t(`cat_${cat}`)}
              <span className="flip-cat-count">{formatNumber(BY_CATEGORY[cat].length)}</span>
            </label>
          ))}
        </fieldset>

        <p className="flip-note">
          {t('flipNote', {
            tax: `${Math.round(taxRate * 100)}%`,
            city,
            count: formatNumber(ids.length),
          })}
        </p>
      </section>

      {status === 'scanning' && (
        <p className="flip-progress" role="status">
          {t('flipProgress', { done: progress.done, total: progress.total })}
        </p>
      )}

      {status === 'error' && (
        <div className="empty-state">
          <BrandGlyph />
          <p className="empty-title">{t('flipErrorTitle')}</p>
          <p className="empty-text">{error ?? t('flipErrorText')}</p>
        </div>
      )}

      {status === 'idle' && (
        <div className="empty-state">
          <BrandGlyph />
          <p className="empty-title">{t('flipEmptyTitle')}</p>
          <p className="empty-text">{t('flipEmptyText', { count: formatNumber(ids.length) })}</p>
        </div>
      )}

      {done && flips.length === 0 && (
        <div className="empty-state">
          <BrandGlyph />
          <p className="empty-title">{t('flipNoneTitle')}</p>
          <p className="empty-text">{t('flipNoneText', { city })}</p>
        </div>
      )}

      {done && flips.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>{t('flipResults')}</h2>
            <span className="flip-count">{t('flipCount', { count: formatNumber(flips.length) })}</span>
          </div>
          <p className="flip-rule">{t('flipRule')}</p>
          <div className="flip-list">
            {flips.map((flip) => {
              const row = NAME_BY_ID.get(flip.id)
              const name = row ? (lang === 'fr' ? row[2] : row[1]) : flip.id
              const buyAgo = agoLabel(flip.buyDate)
              const sellAgo = agoLabel(flip.sellDate)
              return (
                <article className="flip-card" key={`${flip.id}|${flip.buyQuality}`}>
                  <div className="flip-head">
                    <img
                      className="res-icon"
                      src={iconUrl(flip.id)}
                      alt=""
                      aria-hidden="true"
                      width="24"
                      height="24"
                      loading="lazy"
                    />
                    <h3 className="flip-name">{name}</h3>
                    <span className="flip-profit">
                      <span className="flip-profit-value">+{formatNumber(Math.round(flip.profit))}</span>
                      <span className="flip-margin">{(flip.margin * 100).toFixed(1)}%</span>
                    </span>
                  </div>

                  <div className="flip-leg">
                    <span className="flip-leg-tag">{t('flipLegBuy')}</span>
                    <span className="tag">{t(`q${flip.buyQuality}`)}</span>
                    <span className="flip-price">{formatNumber(flip.buy)}</span>
                    <span className="flip-where">{city}</span>
                    {buyAgo && (
                      <time className="flip-time" dateTime={flip.buyDate ?? undefined}>
                        {t('flipUpdated', { ago: buyAgo })}
                      </time>
                    )}
                  </div>

                  <div className="flip-leg">
                    <span className="flip-leg-tag">{t('flipLegSell')}</span>
                    <span className="tag">{t(`q${flip.sellQuality}`)}</span>
                    <span className="flip-price">{formatNumber(flip.sell)}</span>
                    <span className="flip-where">{t('flipBlackMarket')}</span>
                    {sellAgo && (
                      <time className="flip-time" dateTime={flip.sellDate ?? undefined}>
                        {t('flipUpdated', { ago: sellAgo })}
                      </time>
                    )}
                  </div>

                  <p className="flip-foot">
                    {t('flipTaxLine', { tax: formatNumber(Math.round(flip.tax)) })}
                  </p>
                </article>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
