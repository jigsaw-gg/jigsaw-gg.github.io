export function VoteBanner({
  label,
  closeLabel,
  interactive,
  onOpen,
  onDismiss,
}: {
  label: string
  closeLabel: string
  interactive: boolean
  onOpen: () => void
  onDismiss: () => void
}) {
  return (
    <div
      className="untangle-vote-banner"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="untangle-vote-banner__open"
        disabled={!interactive}
        onClick={onOpen}
      >
        {label}
      </button>
      <button
        type="button"
        className="untangle-vote-banner__close"
        aria-label={closeLabel}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  )
}
