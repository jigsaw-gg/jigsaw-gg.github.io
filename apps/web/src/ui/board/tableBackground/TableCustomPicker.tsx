import type { RefObject } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'

export function TableCustomPicker({
  titleId,
  pickerRef,
  color,
  onClose,
  onChange,
}: {
  titleId: string
  pickerRef: RefObject<HTMLInputElement | null>
  color: string
  onClose: () => void
  onChange: (color: string) => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  return (
    <div
      className="table-background table-background__picker-dialog"
      role="presentation"
      onPointerDown={onClose}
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
            {text.backgroundCustom}
          </h2>
          <button
            type="button"
            className="button table-background__close"
            onClick={onClose}
          >
            {text.backgroundClose}
          </button>
        </div>
        <div className="table-background__picker-body">
          <input
            ref={pickerRef}
            type="color"
            className="table-background__picker"
            value={color}
            aria-label={text.backgroundCustom}
            onChange={(event) => onChange(event.target.value)}
          />
          <span className="table-background__picker-hex">{color}</span>
        </div>
      </div>
    </div>
  )
}
