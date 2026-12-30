import { useEffect, useState } from 'react'
import type { UntangleVoteState } from '../../../play/untangle.ts'

export const UNTANGLE_VOTE_MIN_VISIBLE_MS = 1000

type Surface = 'overlay' | 'modal'

interface VisibleVoteUi {
  surface: Surface
  vote: UntangleVoteState
}

export function useUntangleVoteUi(vote: UntangleVoteState, selfId: string) {
  const requestId = vote.requestId
  const liveOpen = vote.phase === 'open' && requestId !== ''

  const [openedId, setOpenedId] = useState('')
  const [dismissedId, setDismissedId] = useState('')
  const [visible, setVisible] = useState<VisibleVoteUi | null>(null)
  const [minElapsed, setMinElapsed] = useState(true)

  if (requestId && openedId && openedId !== requestId) setOpenedId('')
  if (requestId && dismissedId && dismissedId !== requestId) setDismissedId('')

  const activeId = requestId || visible?.vote.requestId || ''
  const initiatorId = liveOpen
    ? vote.initiatorPlayerId
    : (visible?.vote.initiatorPlayerId ?? '')
  const isInitiator =
    selfId !== '' && initiatorId !== '' && initiatorId === selfId
  const dismissed = dismissedId !== '' && dismissedId === activeId
  const modalRequested =
    isInitiator || (openedId !== '' && openedId === activeId)
  const liveSurface: Surface | null =
    !liveOpen || dismissed ? null : modalRequested ? 'modal' : 'overlay'

  if (liveSurface) {
    if (
      !visible ||
      visible.surface !== liveSurface ||
      visible.vote.requestId !== requestId
    ) {
      setVisible({ surface: liveSurface, vote })
      if (minElapsed) setMinElapsed(false)
    } else if (visible.vote !== vote) {
      setVisible({ ...visible, vote })
    }
  } else if (dismissed) {
    if (visible) setVisible(null)
    if (!minElapsed) setMinElapsed(true)
  } else if (visible && minElapsed) {
    setVisible(null)
  }

  useEffect(() => {
    if (minElapsed) return
    const timer = window.setTimeout(
      () => setMinElapsed(true),
      UNTANGLE_VOTE_MIN_VISIBLE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [minElapsed, visible?.surface, visible?.vote.requestId])

  const holding = !liveSurface && !dismissed && visible != null && !minElapsed
  const showModal =
    liveSurface === 'modal' || (holding && visible?.surface === 'modal')
  const showOverlay =
    liveSurface === 'overlay' || (holding && visible?.surface === 'overlay')

  return {
    displayVote: liveOpen ? vote : (visible?.vote ?? vote),
    showModal,
    showOverlay,
    voteLive: liveOpen,
    canDismissModal: !isInitiator,
    openModal: () => {
      if (liveOpen && requestId) setOpenedId(requestId)
    },
    dismiss: () => {
      const id = requestId || visible?.vote.requestId || ''
      if (id) setDismissedId(id)
    },
  }
}
