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
    <button
      type="button"
      className="play-untangle__button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      <UntangleIcon />
    </button>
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
      <path
        d="M5 8.5c2.2-2.4 4.4-2.4 6.2 0s4 2.4 6.3 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M5 15.5c2.2 2.4 4.4 2.4 6.2 0s4-2.4 6.3 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M8.2 6.2 6 4.2M15.8 6.2 18 4.2M8.2 17.8 6 19.8M15.8 17.8 18 19.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  )
}
