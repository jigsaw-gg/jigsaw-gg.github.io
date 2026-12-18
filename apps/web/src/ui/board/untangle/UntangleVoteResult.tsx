import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import type { UntangleVoteState } from '../../../play/untangle.ts'
import type { Messages } from '../../i18n/types.ts'

const RESULT_MS = 3200

function resultMessage(
  vote: UntangleVoteState,
  text: Messages['play'],
): string | null {
  if (vote.phase === 'passed') {
    return vote.resolution === 'veto'
      ? text.untangleResultVetoYes
      : text.untangleResultApproved
  }
  if (vote.phase === 'failed') {
    return vote.resolution === 'veto'
      ? text.untangleResultVetoNo
      : text.untangleResultDeclined
  }
  if (vote.phase === 'idle' && vote.resolution === 'timeout') {
    return text.untangleResultTimeout
  }
  return null
}

export function UntangleVoteResult({ vote }: { vote: UntangleVoteState }) {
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
