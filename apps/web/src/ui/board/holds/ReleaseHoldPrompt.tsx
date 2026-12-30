import { useI18n } from '../../i18n/useI18n.ts'

export function ReleaseHoldPrompt({
  holderName,
  canVote,
  onVote,
}: {
  holderName: string
  canVote: boolean
  onVote: () => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  return (
    <div
      className="release-hold-prompt"
      role="dialog"
      aria-labelledby="release-hold-prompt-title"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <p id="release-hold-prompt-title">{text.releaseHoldHeldBy(holderName)}</p>
      {canVote ? (
        <button type="button" className="button" onClick={onVote}>
          {text.voteToRelease}
        </button>
      ) : (
        <p>{text.releaseHoldSelf}</p>
      )}
    </div>
  )
}
