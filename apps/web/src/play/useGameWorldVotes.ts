import { useCallback, useState, type RefObject } from 'react'
import type { GameSyncSession } from '../network/syncSession.ts'
import { IDLE_FIX_EDGE_VOTE, type FixEdgeVoteState } from './fixEdge.ts'
import { IDLE_UNTANGLE_VOTE, type UntangleVoteState } from './untangle.ts'

export function useGameWorldVotes(
  sessionRef: RefObject<GameSyncSession | null>,
) {
  const [untangleVote, setUntangleVote] =
    useState<UntangleVoteState>(IDLE_UNTANGLE_VOTE)
  const [untangleAnimating, setUntangleAnimating] = useState(false)
  const [fixEdgeVote, setFixEdgeVote] =
    useState<FixEdgeVoteState>(IDLE_FIX_EDGE_VOTE)
  const [edgeFixed, setEdgeFixed] = useState(false)
  const [edgeGroup, setEdgeGroup] = useState<string | null>(null)

  const requestUntangle = useCallback(() => {
    sessionRef.current?.sendRequestUntangle()
  }, [sessionRef])
  const castUntangleVote = useCallback(
    (approve: boolean) => {
      sessionRef.current?.sendCastUntangleVote(approve)
    },
    [sessionRef],
  )
  const vetoUntangle = useCallback(
    (approve: boolean) => {
      sessionRef.current?.sendVetoUntangle(approve)
    },
    [sessionRef],
  )
  const setUntangleVoteConfig = useCallback(
    (approvalPercent: number, timeoutMs: number) => {
      sessionRef.current?.sendUntangleVoteConfig(approvalPercent, timeoutMs)
    },
    [sessionRef],
  )
  const requestFixEdge = useCallback(() => {
    sessionRef.current?.sendRequestFixEdge()
  }, [sessionRef])
  const castFixEdgeVote = useCallback(
    (approve: boolean) => {
      sessionRef.current?.sendCastFixEdgeVote(approve)
    },
    [sessionRef],
  )
  const vetoFixEdge = useCallback(
    (approve: boolean) => {
      sessionRef.current?.sendVetoFixEdge(approve)
    },
    [sessionRef],
  )

  return {
    untangleVote,
    setUntangleVote,
    untangleAnimating,
    setUntangleAnimating,
    fixEdgeVote,
    setFixEdgeVote,
    edgeFixed,
    setEdgeFixed,
    edgeGroup,
    setEdgeGroup,
    requestUntangle,
    castUntangleVote,
    vetoUntangle,
    setUntangleVoteConfig,
    requestFixEdge,
    castFixEdgeVote,
    vetoFixEdge,
  }
}
