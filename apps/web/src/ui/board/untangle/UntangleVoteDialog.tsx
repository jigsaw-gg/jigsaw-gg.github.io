import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import { playerNameWithAnimal } from '../../../playerAnimal.ts'
import type { UntangleVoteState } from '../../../play/untangle.ts'

function remainingSeconds(deadlineMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000))
}

function useVoteCountdown(deadlineMs: number, open: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!open) return
    const tick = () => setNowMs(Date.now())
    const start = window.setTimeout(tick, 0)
    const timer = window.setInterval(tick, 250)
    return () => {
      window.clearTimeout(start)
      window.clearInterval(timer)
    }
  }, [open, deadlineMs])
  return remainingSeconds(deadlineMs, nowMs)
}

export function UntangleVoteDialog({
  vote,
  open,
  live,
  selfId,
  players,
  onVote,
  onVeto,
  onClose,
}: {
  vote: UntangleVoteState
  open: boolean
  live: boolean
  selfId: string
  players: readonly { id: string; name: string }[]
  onVote: (approve: boolean) => void
  onVeto: (approve: boolean) => void
  onClose?: () => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  const secondsLeft = useVoteCountdown(vote.deadlineMs, open && live)
  if (!open) return null
  const names = new Map(players.map((player) => [player.id, player.name]))
  const rows =
    vote.voters.length > 0
      ? vote.voters
      : vote.ballots.map((ballot) => ({
          playerId: ballot.playerId,
          displayName: '',
          choice: ballot.approve ? ('yes' as const) : ('no' as const),
        }))
  const nameFor = (playerId: string, displayName: string) =>
    displayName.trim() || names.get(playerId)?.trim() || playerId
  const mine = rows.find((row) => row.playerId === selfId)
  const yes = rows.filter((row) => row.choice === 'yes').length
  const no = rows.filter((row) => row.choice === 'no').length
  const initiator = playerNameWithAnimal(
    nameFor(
      vote.initiatorPlayerId,
      rows.find((row) => row.playerId === vote.initiatorPlayerId)
        ?.displayName ?? '',
    ),
  )
  const isCreator = selfId === vote.creatorPlayerId
  return (
    <div
      className="untangle-vote"
      role="dialog"
      aria-modal="true"
      aria-labelledby="untangle-vote-title"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="untangle-vote__panel">
        <div className="untangle-vote__head">
          <h2 id="untangle-vote-title" className="untangle-vote__title">
            {text.untangleVoteTitle}
          </h2>
          {onClose ? (
            <button
              type="button"
              className="untangle-vote__close"
              aria-label={text.untangleVoteClose}
              onClick={onClose}
            >
              ×
            </button>
          ) : null}
        </div>
        <p className="untangle-vote__lede">
          {text.untangleVoteLede(initiator, vote.config.approvalPercent)}
        </p>
        <p className="untangle-vote__tally">
          {text.untangleVoteTally(yes, no, vote.yesNeeded, vote.eligibleCount)}
        </p>
        <p className="untangle-vote__countdown" aria-live="polite">
          {text.untangleCountdown(secondsLeft)}
        </p>
        <ul className="untangle-vote__list">
          {rows.map((row) => (
            <li
              key={row.playerId}
              className={
                row.playerId === selfId
                  ? 'untangle-vote__voter--self'
                  : undefined
              }
            >
              {row.playerId === selfId
                ? `${playerNameWithAnimal(nameFor(row.playerId, row.displayName))} (${messages.player.you})`
                : playerNameWithAnimal(nameFor(row.playerId, row.displayName))}
              {': '}
              {row.choice === 'yes'
                ? text.untangleYes
                : row.choice === 'no'
                  ? text.untangleNo
                  : text.untanglePending}
            </li>
          ))}
        </ul>
        <div className="untangle-vote__actions">
          <button
            type="button"
            className="button"
            aria-pressed={mine?.choice === 'yes'}
            disabled={!live}
            onClick={() => onVote(true)}
          >
            {text.untangleYes}
          </button>
          <button
            type="button"
            className="button"
            aria-pressed={mine?.choice === 'no'}
            disabled={!live}
            onClick={() => onVote(false)}
          >
            {text.untangleNo}
          </button>
        </div>
        {isCreator ? (
          <div className="untangle-vote__veto">
            <p>{text.untangleVetoHint}</p>
            <div className="untangle-vote__actions">
              <button
                type="button"
                className="button"
                disabled={!live}
                onClick={() => onVeto(true)}
              >
                {text.untangleVetoYes}
              </button>
              <button
                type="button"
                className="button"
                disabled={!live}
                onClick={() => onVeto(false)}
              >
                {text.untangleVetoNo}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
