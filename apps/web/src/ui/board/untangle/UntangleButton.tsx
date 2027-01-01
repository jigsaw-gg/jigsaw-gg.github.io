import { MiniButtonTooltip } from '../../components/MiniButtonTooltip.tsx'
import { useI18n } from '../../i18n/useI18n.ts'

export function UntangleButton({
  disabled,
  onClick,
}: {
  disabled?: boolean
  onClick: () => void
}) {
  const { messages } = useI18n()
  const label = messages.play.untangle
  return (
    <MiniButtonTooltip label={label} align="end">
      <button
        type="button"
        className="play-untangle__button"
        aria-label={label}
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClick}
      >
        <UntangleIcon />
      </button>
    </MiniButtonTooltip>
  )
}

function UntangleIcon() {
  return (
    <svg
      className="play-untangle__icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <rect
        x="4.25"
        y="4.25"
        width="6.5"
        height="6.5"
        rx="1.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="13.25"
        y="4.25"
        width="6.5"
        height="6.5"
        rx="1.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="4.25"
        y="13.25"
        width="6.5"
        height="6.5"
        rx="1.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="13.25"
        y="13.25"
        width="6.5"
        height="6.5"
        rx="1.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  )
}
