import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { MiniButtonTooltip } from '../../components/MiniButtonTooltip.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { TelemetryOptIn } from '../../components/TelemetryOptIn.tsx'
import { UntangleVoteSettings } from '../untangle/UntangleVoteSettings.tsx'
import type { UntangleVoteConfigState } from '../../../play/untangle.ts'
import { TableBackgroundDialog } from './TableBackgroundDialog.tsx'
import { TableCustomPicker } from './TableCustomPicker.tsx'
import {
  rememberedCustomColor,
  type ImageContrast,
  type SuggestedVariant,
  type TableBackgroundPref,
} from './tableBackgroundPref.ts'
import type { AdaptiveBackgroundState } from './useAdaptiveBackground.ts'

const FALLBACK_COLOR = '#6b7280'

export function TableSettings({
  pref,
  onChange,
  contrast,
  extras,
  adaptive,
  untangleConfig,
  canEditUntangle,
  onUntangleConfig,
}: {
  pref: TableBackgroundPref
  onChange: (pref: TableBackgroundPref) => void
  contrast: ImageContrast
  extras: readonly string[]
  adaptive: AdaptiveBackgroundState
  untangleConfig?: UntangleVoteConfigState
  canEditUntangle?: boolean
  onUntangleConfig?: (approvalPercent: number, timeoutMs: number) => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  const titleId = useId()
  const pickerTitleId = useId()
  const untangleTitleId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [untangleOpen, setUntangleOpen] = useState(false)

  function closeDialog() {
    setPickerOpen(false)
    setDialogOpen(false)
  }

  useEffect(() => {
    if (!menuOpen && !dialogOpen && !untangleOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (pickerOpen) setPickerOpen(false)
      else if (dialogOpen) {
        setPickerOpen(false)
        setDialogOpen(false)
      } else if (untangleOpen) setUntangleOpen(false)
      else setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen, dialogOpen, pickerOpen, untangleOpen])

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

  function chooseAdaptive() {
    setPickerOpen(false)
    onChange({ mode: 'adaptive', ...keptCustom() })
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
      <MiniButtonTooltip
        label={text.settings}
        align="end"
        suppressed={menuOpen}
      >
        <button
          type="button"
          className="play-settings__button"
          aria-label={text.settings}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <GearIcon />
        </button>
      </MiniButtonTooltip>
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
          <TelemetryOptIn className="play-settings__check" />
          {canEditUntangle && untangleConfig && onUntangleConfig ? (
            <button
              type="button"
              className="play-settings__item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                setUntangleOpen(true)
              }}
            >
              {text.untangleVoteSettings}
            </button>
          ) : null}
        </div>
      ) : null}
      {dialogOpen ? (
        <TableBackgroundDialog
          titleId={titleId}
          pref={pref}
          contrast={contrast}
          extras={extras}
          adaptive={adaptive}
          suggested={suggested}
          customColor={customColor}
          suggestedVariant={suggestedVariant}
          onClose={closeDialog}
          onNeural={chooseNeural}
          onAdaptive={chooseAdaptive}
          onSuggested={chooseSuggested}
          onSuggestedExtra={chooseSuggestedExtra}
          onCustom={openCustom}
        />
      ) : null}
      {untangleOpen && untangleConfig && onUntangleConfig ? (
        <UntangleVoteSettings
          key={`${untangleConfig.approvalPercent}-${untangleConfig.timeoutMs}`}
          titleId={untangleTitleId}
          config={untangleConfig}
          onClose={() => setUntangleOpen(false)}
          onSave={onUntangleConfig}
        />
      ) : null}
      {pickerOpen ? (
        <TableCustomPicker
          titleId={pickerTitleId}
          pickerRef={pickerRef}
          color={customColor ?? suggested ?? FALLBACK_COLOR}
          onClose={closePicker}
          onChange={chooseCustom}
        />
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
