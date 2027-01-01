import { MiniButtonTooltip } from '../../components/MiniButtonTooltip.tsx'
import { useI18n } from '../../i18n/useI18n.ts'

export function FixEdgeButton({
  disabled,
  onClick,
}: {
  disabled?: boolean
  onClick: () => void
}) {
  const { messages } = useI18n()
  const label = messages.play.fixEdge
  return (
    <MiniButtonTooltip label={label} align="end">
      <button
        type="button"
        className="play-fix-edge__button"
        aria-label={label}
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClick}
      >
        <FixEdgeIcon />
      </button>
    </MiniButtonTooltip>
  )
}

function FixEdgeIcon() {
  return (
    <svg
      className="play-fix-edge__icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="8"
        y="8"
        width="8"
        height="8"
        rx="1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  )
}
