import { useEffect, useState } from 'react'
import type { ReleaseHoldVoteState } from '../../../play/releaseHold.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import type { Messages } from '../../i18n/types.ts'

const RESULT_MS = 3200

function resultMessage(
  vote: ReleaseHoldVoteState,
  text: Messages['play'],
): string | null {
  if (vote.phase === 'passed') {
    return vote.resolution === 'veto'
      ? text.releaseHoldResultVetoYes
      : text.releaseHoldResultApproved
  }
  if (vote.phase === 'failed') {
    return vote.resolution === 'veto'
      ? text.releaseHoldResultVetoNo
      : text.releaseHoldResultDeclined
  }
  if (vote.phase === 'idle' && vote.resolution === 'timeout') {
    return text.releaseHoldResultTimeout
  }
  return null
}

export function ReleaseHoldVoteResult({
  vote,
}: {
  vote: ReleaseHoldVoteState
}) {
  const { messages } = useI18n()
  const text = messages.play
  const [seenPhase, setSeenPhase] = useState(vote.phase)
  const [seenResolution, setSeenResolution] = useState(vote.resolution)
  const [message, setMessage] = useState<string | null>(null)
  if (seenPhase !== vote.phase || seenResolution !== vote.resolution) {
    setSeenPhase(vote.phase)
    setSeenResolution(vote.resolution)
    if (seenPhase === 'open' && vote.phase !== 'open') {
      const next = resultMessage(vote, text)
      if (next) setMessage(next)
    }
  }

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(null), RESULT_MS)
    return () => window.clearTimeout(timer)
  }, [message])

  if (!message) return null
  return (
    <div className="untangle-result" role="status" aria-live="polite">
      {message}
    </div>
  )
}
