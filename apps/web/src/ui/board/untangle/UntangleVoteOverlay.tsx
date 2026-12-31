import { useI18n } from '../../i18n/useI18n.ts'
import { VoteBanner } from './VoteBanner.tsx'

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
    <VoteBanner
      label={text.untangleVoteBanner}
      closeLabel={text.untangleVoteClose}
      interactive={interactive}
      onOpen={onOpen}
      onDismiss={onDismiss}
    />
  )
}
