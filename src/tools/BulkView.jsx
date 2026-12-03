import { useMemo, useRef, useState } from 'react'
import BrandGlyph from '../components/BrandGlyph.jsx'
import MissingList from '../components/MissingList.jsx'
import NumberInput from '../components/NumberInput.jsx'
import { bulkCompute, gradesFor } from '../lib/bulk.js'
import { formatNumber } from '../lib/calculate.js'
import { importFromScreenshot, mergeStock } from '../lib/screenshotImport.js'
import { TIERS, TYPES, iconOf, makeId } from '../data/resources'
import { useI18n } from '../i18n.jsx'

/**
 * Bulk mode: one field per raw resource — T2–T8 × 5 types × every grade the
 * type has (.0–.4, stone .0–.3) — for the whole stock. Each type and grade
 * climbs to the highest tier held for it (enchanted raws refine up their own
 * grade), the planned outputs are listed, and every shortfall gathers into a
 * single missing list.
 */
export default function BulkView({ bulk, onChange, craftMaxAll = false, onCraftMaxAllChange }) {
  const { t, lang, resourceName } = useI18n()

  const { plans, rows } = useMemo(() => bulkCompute(bulk, { craftMaxAll }), [bulk, craftMaxAll])
  const hasStock = Object.values(bulk).some((v) => v !== '' && v != null)

  const setCell = (id, value) => onChange({ ...bulk, [id]: value })

  /* --- Screenshot import ------------------------------------------- */
  const [importState, setImportState] = useState(null) // null | {stage|stacks|error}
  const [edits, setEdits] = useState({}) // review-stage quantity edits, id -> string
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef(null)

  const startImport = async (file) => {
    if (!file || !file.type.startsWith('image/')) return
    setImportState({ stage: 'reading' })
    setEdits({})
    try {
      const stacks = await importFromScreenshot(file, {
        onStage: (stage) => setImportState((prev) => (prev ? { ...prev, stage } : prev)),
      })
      setImportState({ stacks })
    } catch (err) {
      setImportState({ error: err?.message ?? 'unknown' })
    }
  }

  const closeImport = () => {
    setImportState(null)
    setEdits({})
  }

  const applyImport = () => {
    const stacks = importState.stacks.map((s) => ({
      id: s.id,
      quantity: /^\d+$/.test(edits[s.id] ?? '') ? parseInt(edits[s.id], 10) : s.quantity,
    }))
    onChange(mergeStock(bulk, stacks))
    closeImport()
  }

  const stageText = importState?.stage
    ? t(`importStage${importState.stage.charAt(0).toUpperCase()}${importState.stage.slice(1)}`)
    : ''
  const errorText = importState?.error
    ? importState.error === 'no-grid'
      ? t('importErrGrid')
      : importState.error === 'no-resources'
        ? t('importErrNone')
        : t('importErrGeneric')
    : ''

  return (
    <>
      {importState && (
        <section className="panel import-panel">
          <div className="panel-head">
            <h2>{t('importTitle')}</h2>
            <div className="panel-actions">
              {importState.stacks && (
                <button type="button" className="btn-ghost" onClick={applyImport}>
                  {t('importApply')}
                </button>
              )}
              <button type="button" className="btn-ghost" onClick={closeImport}>
                {importState.stacks ? t('importCancel') : t('importClose')}
              </button>
            </div>
          </div>
          {errorText && <p className="import-error">{errorText}</p>}
          {!errorText && !importState.stacks && <p className="summary">{stageText}</p>}
          {importState.stacks && (
            <>
              <p className="summary">{t('importSummary', { count: importState.stacks.length })}</p>
              <ul className="import-list">
                {importState.stacks.map((s) => (
                  <li className="import-row" key={s.id}>
                    <img
                      className="res-icon"
                      src={iconOf(s.id)}
                      alt=""
                      aria-hidden="true"
                      width="24"
                      height="24"
                    />
                    <span className="import-name">{resourceName(s.id)}</span>
                    <NumberInput
                      aria-label={t('ariaOwned', { name: resourceName(s.id) })}
                      value={edits[s.id] ?? String(s.quantity)}
                      onChange={(value) => setEdits((prev) => ({ ...prev, [s.id]: value }))}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section
        className={`panel${dragging ? ' is-dragging' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          startImport(e.dataTransfer.files?.[0])
        }}
      >
        <div className="panel-head">
          <h2>{t('bulkStockTitle')}</h2>
          <div className="panel-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => fileRef.current?.click()}
              title={t('importHint')}
            >
              {t('importShot')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                startImport(file)
              }}
            />
            <button
              type="button"
              className={`bulk-max-toggle ${craftMaxAll ? 'is-active' : ''}`}
              aria-pressed={craftMaxAll}
              onClick={() => onCraftMaxAllChange?.(!craftMaxAll)}
              disabled={!hasStock}
              title={t('craftMaxAllHint')}
            >
              {t('craftMaxAll')}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => onChange({})}
              disabled={!hasStock}
            >
              {t('clearStock')}
            </button>
          </div>
        </div>

        <div className="bulk-grid">
          {/* Tier header row — cells carry their own labels on small screens. */}
          <div className="bulk-head" aria-hidden="true">
            <span />
            {TIERS.map((tier) => (
              <span key={tier}>T{tier}</span>
            ))}
          </div>

          {TYPES.map((type) => (
            <div className="bulk-group" key={type.id}>
              <h3 className="bulk-group-name">{lang === 'fr' ? type.labelFr : type.label}</h3>
              {gradesFor(type.id).map((grade) => (
                <div className="bulk-line" key={grade}>
                  <span className="bulk-grade">.{grade}</span>
                  {TIERS.map((tier) => {
                    // Enchanted raws only exist from T4 up — no T2/T3 cells.
                    if (grade > 0 && tier < 4) {
                      return <span className="bulk-cell is-empty" key={tier} aria-hidden="true" />
                    }
                    const id = makeId(type.id, tier, 'raw', grade)
                    const name = resourceName(id)
                    return (
                      <label className="bulk-cell" key={tier} htmlFor={`bulk-${id}`}>
                        <span className="field-label">T{tier}</span>
                        <NumberInput
                          id={`bulk-${id}`}
                          placeholder="0"
                          aria-label={t('ariaOwned', { name })}
                          value={bulk[id] ?? ''}
                          onChange={(value) => setCell(id, value)}
                        />
                      </label>
                    )
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>

        <p className="recipe-note">{craftMaxAll ? t('craftMaxAllNote') : t('bulkNote')}</p>
      </section>

      {plans.length === 0 ? (
        <div className="empty-state">
          <BrandGlyph />
          <p className="empty-title">{t('bulkEmptyTitle')}</p>
          <p className="empty-text">{t('bulkEmptyText')}</p>
        </div>
      ) : (
        <>
          <section className="panel">
            <div className="panel-head">
              <h2>{t('bulkPlanTitle')}</h2>
            </div>
            {craftMaxAll && <p className="summary">{t('craftMaxAllSummary')}</p>}
            <ul className="bulk-plans">
              {plans.map((plan) => (
                <li className="bulk-plan" key={plan.targetId}>
                  <img
                    className="res-icon"
                    src={iconOf(plan.targetId)}
                    alt=""
                    aria-hidden="true"
                    width="24"
                    height="24"
                  />
                  <span className="bulk-plan-qty">{formatNumber(plan.quantity)}×</span>
                  <span className="bulk-plan-name">{resourceName(plan.targetId)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>{t('panelMissing')}</h2>
            </div>
            <MissingList rows={rows} />
          </section>
        </>
      )}
    </>
  )
}
