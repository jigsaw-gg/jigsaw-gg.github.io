import { useI18n } from '../../i18n/useI18n.ts'
import { SUGGESTED_EXTRA_COUNT } from './suggestClothColors.ts'
import type {
  ImageContrast,
  SuggestedVariant,
  TableBackgroundPref,
} from './tableBackgroundPref.ts'
import type { AdaptiveBackgroundState } from './useAdaptiveBackground.ts'

export function TableBackgroundDialog({
  titleId,
  pref,
  contrast,
  extras,
  adaptive,
  suggested,
  customColor,
  suggestedVariant,
  onClose,
  onNeural,
  onAdaptive,
  onSuggested,
  onSuggestedExtra,
  onCustom,
}: {
  titleId: string
  pref: TableBackgroundPref
  contrast: ImageContrast
  extras: readonly string[]
  adaptive: AdaptiveBackgroundState
  suggested: string | undefined
  customColor: string | undefined
  suggestedVariant: number
  onClose: () => void
  onNeural: () => void
  onAdaptive: () => void
  onSuggested: () => void
  onSuggestedExtra: (variant: SuggestedVariant) => void
  onCustom: () => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  return (
    <div
      className="table-background"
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
            {text.backgroundTitle}
          </h2>
          <button
            type="button"
            className="button table-background__close"
            onClick={onClose}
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
            onClick={onNeural}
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
                  onClick={onSuggested}
                >
                  <span className="table-background__tile-label">
                    {text.backgroundSuggested}
                  </span>
                </button>
                <div className="table-background__swatches">
                  {Array.from({ length: SUGGESTED_EXTRA_COUNT }, (_, index) => {
                    const color = extras[index]
                    const variant = (index + 1) as SuggestedVariant
                    const selected = suggestedVariant === variant && !!color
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
                        onClick={() => onSuggestedExtra(variant)}
                      />
                    )
                  })}
                </div>
              </div>
              <button
                type="button"
                className={
                  pref.mode === 'solid' && pref.source === 'custom'
                    ? 'table-background__cell table-background__custom table-background__cell--selected'
                    : 'table-background__cell table-background__custom'
                }
                style={customColor ? { background: customColor } : undefined}
                role="radio"
                aria-checked={pref.mode === 'solid' && pref.source === 'custom'}
                onClick={onCustom}
              >
                <span className="table-background__tile-label">
                  {text.backgroundCustom}
                </span>
              </button>
            </div>
          </div>
          <button
            type="button"
            className={
              pref.mode === 'adaptive'
                ? 'table-background__cell table-background__adaptive table-background__cell--selected'
                : 'table-background__cell table-background__adaptive'
            }
            role="radio"
            aria-checked={pref.mode === 'adaptive'}
            onClick={onAdaptive}
          >
            <span className="table-background__tile-label">
              {text.backgroundAdaptive}
            </span>
          </button>
        </div>
        {contrast.status === 'loading' ? (
          <p className="table-background__note">{text.backgroundAnalyzing}</p>
        ) : null}
        {contrast.status === 'failed' ? (
          <p className="table-background__note">
            {text.backgroundAnalysisFailed}
          </p>
        ) : null}
        {pref.mode === 'adaptive' && adaptive.status === 'loading' ? (
          <p className="table-background__note">
            {text.backgroundAdaptiveLoading}
          </p>
        ) : null}
        {pref.mode === 'adaptive' && adaptive.status === 'failed' ? (
          <p className="table-background__note">
            {text.backgroundAdaptiveFailed}
          </p>
        ) : null}
      </div>
    </div>
  )
}
