import { useI18n } from '../../i18n/useI18n.ts'

export function UntangleVoteOverlay({
  interactive,
  onOpen,
  onDismiss,
}: {
  interactive: boolean
  onOpen: () => void
  onDismiss: () => void
}) {
  const { messages } = useI18n()
  const text = messages.play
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
        {text.untangleVoteBanner}
      </button>
      <button
        type="button"
        className="untangle-vote-banner__close"
        aria-label={text.untangleVoteClose}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  )
}
