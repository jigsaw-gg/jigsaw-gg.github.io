import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useI18n } from '../../i18n/useI18n.ts'
import { SUGGESTED_EXTRA_COUNT } from './suggestClothColors.ts'
import {
  rememberedCustomColor,
  type ImageContrast,
  type SuggestedVariant,
  type TableBackgroundPref,
} from './tableBackgroundPref.ts'

const FALLBACK_COLOR = '#6b7280'

export function TableSettings({
  pref,
  onChange,
  contrast,
  extras,
}: {
  pref: TableBackgroundPref
  onChange: (pref: TableBackgroundPref) => void
  contrast: ImageContrast
  extras: readonly string[]
}) {
  const { messages } = useI18n()
  const text = messages.play
  const titleId = useId()
  const pickerTitleId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)

  function closeDialog() {
    setPickerOpen(false)
    setDialogOpen(false)
  }

  useEffect(() => {
    if (!menuOpen && !dialogOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (pickerOpen) setPickerOpen(false)
      else if (dialogOpen) {
        setPickerOpen(false)
        setDialogOpen(false)
      } else setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen, dialogOpen, pickerOpen])

  useEffect(() => {
    if (!menuOpen) return
    const onPointer = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointer, true)
    return () => document.removeEventListener('pointerdown', onPointer, true)
  }, [menuOpen])

  const suggested =
    contrast.status === 'ready' ? contrast.contrastHex : undefined
  const customColor = rememberedCustomColor(pref)
  const suggestedVariant =
    pref.mode === 'solid' && pref.source === 'suggested'
      ? (pref.variant ?? 0)
      : -1

  function keptCustom(): { customColor?: string } {
    return customColor ? { customColor } : {}
  }

  function chooseNeural() {
    setPickerOpen(false)
    onChange({ mode: 'neural', ...keptCustom() })
  }

  function chooseSuggested() {
    setPickerOpen(false)
    onChange({ mode: 'solid', source: 'suggested', ...keptCustom() })
  }

  function chooseSuggestedExtra(variant: SuggestedVariant) {
    setPickerOpen(false)
    onChange({
      mode: 'solid',
      source: 'suggested',
      variant,
      ...keptCustom(),
    })
  }

  function chooseCustom(color: string) {
    onChange({ mode: 'solid', source: 'custom', color: color.toLowerCase() })
  }

  function openCustom() {
    const color = customColor ?? suggested ?? FALLBACK_COLOR
    if (!(pref.mode === 'solid' && pref.source === 'custom')) {
      chooseCustom(color)
    }
    flushSync(() => setPickerOpen(true))
    const picker = pickerRef.current
    if (!picker) return
    try {
      picker.showPicker()
    } catch {
      picker.click()
    }
  }

  function closePicker() {
    pickerRef.current?.blur()
    setPickerOpen(false)
  }

  return (
    <div
      ref={rootRef}
      className="play-settings"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="play-settings__button"
        aria-label={text.settings}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={text.settings}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <GearIcon />
      </button>
      {menuOpen ? (
        <div className="play-settings__menu" role="menu">
          <button
            type="button"
            className="play-settings__item"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false)
              setDialogOpen(true)
            }}
          >
            {text.background}
          </button>
        </div>
      ) : null}
      {dialogOpen ? (
        <div
          className="table-background"
          role="presentation"
          onPointerDown={closeDialog}
        >
          <div
            className="table-background__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="table-background__head">
              <h2 id={titleId} className="table-background__title">
                {text.backgroundTitle}
              </h2>
              <button
                type="button"
                className="button table-background__close"
                onClick={closeDialog}
              >
                {text.backgroundClose}
              </button>
            </div>
            <div
              className="table-background__map"
              role="radiogroup"
              aria-label={text.backgroundTitle}
            >
              <button
                type="button"
                className={
                  pref.mode === 'neural'
                    ? 'table-background__cell table-background__neural table-background__cell--selected'
                    : 'table-background__cell table-background__neural'
                }
                role="radio"
                aria-checked={pref.mode === 'neural'}
                onClick={chooseNeural}
              >
                <span className="table-background__tile-label">
                  {text.backgroundNeural}
                </span>
              </button>
              <div
                className={
                  pref.mode === 'solid'
                    ? 'table-background__group table-background__group--selected'
                    : 'table-background__group'
                }
                role="group"
                aria-label={text.backgroundSolid}
              >
                <div className="table-background__group-label">
                  {text.backgroundSolid}
                </div>
                <div className="table-background__group-tiles">
                  <div
                    className="table-background__group table-background__suggested"
                    role="group"
                    aria-label={text.backgroundSuggested}
                  >
                    <button
                      type="button"
                      className={
                        suggestedVariant === 0
                          ? 'table-background__cell table-background__cell--selected'
                          : 'table-background__cell'
                      }
                      style={{ background: suggested ?? 'transparent' }}
                      role="radio"
                      aria-checked={suggestedVariant === 0}
                      disabled={contrast.status !== 'ready'}
                      onClick={chooseSuggested}
                    >
                      <span className="table-background__tile-label">
                        {text.backgroundSuggested}
                      </span>
                    </button>
                    <div className="table-background__swatches">
                      {Array.from(
                        { length: SUGGESTED_EXTRA_COUNT },
                        (_, index) => {
                          const color = extras[index]
                          const variant = (index + 1) as SuggestedVariant
                          const selected =
                            suggestedVariant === variant && !!color
                          return (
                            <button
                              key={variant}
                              type="button"
                              className={
                                selected
                                  ? 'table-background__swatch table-background__swatch--selected'
                                  : 'table-background__swatch'
                              }
                              style={color ? { background: color } : undefined}
                              role="radio"
                              aria-checked={selected}
                              aria-label={`${text.backgroundSuggested} ${variant}`}
                              disabled={!color}
                              onClick={() => chooseSuggestedExtra(variant)}
                            />
                          )
                        },
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={
                      pref.mode === 'solid' && pref.source === 'custom'
                        ? 'table-background__cell table-background__custom table-background__cell--selected'
                        : 'table-background__cell table-background__custom'
                    }
                    style={
                      customColor ? { background: customColor } : undefined
                    }
                    role="radio"
                    aria-checked={
                      pref.mode === 'solid' && pref.source === 'custom'
                    }
                    onClick={openCustom}
                  >
                    <span className="table-background__tile-label">
                      {text.backgroundCustom}
                    </span>
                  </button>
                </div>
              </div>
            </div>
            {contrast.status === 'loading' ? (
              <p className="table-background__note">
                {text.backgroundAnalyzing}
              </p>
            ) : null}
            {contrast.status === 'failed' ? (
              <p className="table-background__note">
                {text.backgroundAnalysisFailed}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {pickerOpen ? (
        <div
          className="table-background table-background__picker-dialog"
          role="presentation"
          onPointerDown={closePicker}
        >
          <div
            className="table-background__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby={pickerTitleId}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="table-background__head">
              <h2 id={pickerTitleId} className="table-background__title">
                {text.backgroundCustom}
              </h2>
              <button
                type="button"
                className="button table-background__close"
                onClick={closePicker}
              >
                {text.backgroundClose}
              </button>
            </div>
            <div className="table-background__picker-body">
              <input
                ref={pickerRef}
                type="color"
                className="table-background__picker"
                value={customColor ?? suggested ?? FALLBACK_COLOR}
                aria-label={text.backgroundCustom}
                onChange={(event) => chooseCustom(event.target.value)}
              />
              <span className="table-background__picker-hex">
                {customColor ?? suggested ?? FALLBACK_COLOR}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function GearIcon() {
  return (
    <svg
      className="play-settings__icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.2 7.2 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.58.22-1.12.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.6.22l2.39-.96c.5.4 1.05.72 1.63.94l.36 2.54c.05.24.26.42.5.42h3.84c.24 0 .45-.18.5-.42l.36-2.54c.58-.22 1.13-.54 1.63-.94l2.39.96c.22.09.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
      />
    </svg>
  )
}
