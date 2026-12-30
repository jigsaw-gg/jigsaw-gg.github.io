import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { HeldGroup } from '../network/gen/game_pb.ts'
import { setPlayTransport } from '../otel/index.ts'
import { buildPuzzle } from '../jigsaw/index.ts'
import { scatterPieces, type Placement } from '../world/placement/index.ts'
import type { PuzzleSetup } from './session.ts'
import type { BoardSnapshotJson, PlayEndpoints } from '../network/gameClient.ts'
import type { MousePathSmoother } from '../world/mousePathSmoother/index.ts'
import type { GameSyncSession } from '../network/syncSession.ts'
import type {
  LocalDrag,
  RemoteCursor,
  RemoteHeld,
  RemotePresentationPhase,
  SyncApi,
} from '../world/models.ts'
import {
  WireTraceBuffer,
  type WireTraceTrack,
} from '../world/wireTraceBuffer.ts'
import { runWorldSession } from './worldSession/run.ts'
import type { UntangleVoteState } from './untangle.ts'
import type { FixEdgeVoteState } from './fixEdge.ts'
import type { HoldView } from './holds.ts'
import {
  IDLE_RELEASE_HOLD_VOTE,
  type ReleaseHoldVoteState,
} from './releaseHold.ts'
import { useGameWorldVotes } from './useGameWorldVotes.ts'

export type { RemoteCursor }

export function useGameWorld(
  sessionId: string,
  player: { id: string; name: string },
  setup: PuzzleSetup | null,
  cols: number | null,
  rows: number | null,
  board: BoardSnapshotJson | null,
  play: PlayEndpoints | null,
  joinGeneration: number,
  applyPresence: (
    players: {
      playerId: string
      displayName: string
      online: boolean
      connections?: number
    }[],
  ) => void,
  peerNames: ReadonlyMap<string, string>,
  fallbackPlayerName: string,
): {
  placements: Placement[] | null
  cursors: RemoteCursor[]
  raisedGroups: readonly string[]
  masterId: string | null
  yieldNonce: number
  transport: 'webtransport' | 'websocket' | null
  rttMs: number | null
  linkStallSeconds: number | null
  reportPointer: (x: number, y: number) => void
  reportPointerGone: () => void
  reportDrag: (placements: Placement[], anchorId: string) => void
  reportRotate: (anchorId: string, quarterTurns: number) => void
  reportDragEnd: (placements: Placement[]) => void
  reportDragCancel: () => void
  wireTracks: readonly WireTraceTrack[]
  untangleVote: UntangleVoteState
  untangleAnimating: boolean
  requestUntangle: () => void
  castUntangleVote: (approve: boolean) => void
  vetoUntangle: (approve: boolean) => void
  setUntangleVoteConfig: (approvalPercent: number, timeoutMs: number) => void
  holds: HoldView[]
  won: boolean
  serverTimeMs: number
  releaseHoldVote: ReleaseHoldVoteState
  requestReleaseHold: (groupId: number, anchorPieceIndex: number) => void
  castReleaseHoldVote: (approve: boolean) => void
  vetoReleaseHold: (approve: boolean) => void
  fixEdgeVote: FixEdgeVoteState
  edgeFixed: boolean
  edgeGroup: string | null
  requestFixEdge: () => void
  castFixEdgeVote: (approve: boolean) => void
  vetoFixEdge: (approve: boolean) => void
} {
  const built = useMemo(() => {
    if (!setup || cols === null || rows === null) return null
    const model = buildPuzzle(setup)
    const scattered = scatterPieces(model, setup.seed)
    return {
      key: `${sessionId}:${setup.seed}:${setup.pieceCount}:${setup.imageWidth}x${setup.imageHeight}`,
      cols,
      rows,
      cellW: scattered.cellW,
      cellH: scattered.cellH,
      template: scattered.placements,
    }
  }, [sessionId, setup, cols, rows])

  const [view, setView] = useState<Placement[] | null>(null)
  const [cursors, setCursors] = useState<RemoteCursor[]>([])
  const [raisedGroups, setRaisedGroups] = useState<readonly string[]>([])
  const [yieldNonce, setYieldNonce] = useState(0)
  const [transport, setTransportState] = useState<
    'webtransport' | 'websocket' | null
  >(null)
  const setTransport = useCallback(
    (kind: 'webtransport' | 'websocket' | null) => {
      setTransportState(kind)
      setPlayTransport(kind)
    },
    [],
  )
  const [rttMs, setRttMs] = useState<number | null>(null)
  const [linkStallSeconds, setLinkStallSeconds] = useState<number | null>(null)
  const wireTraceBuffer = useMemo(() => new WireTraceBuffer(), [])
  const [wireTracks, setWireTracks] = useState<readonly WireTraceTrack[]>([])
  const [holds, setHolds] = useState<HoldView[]>([])
  const [won, setWon] = useState(false)
  const [serverTimeMs, setServerTimeMs] = useState(0)
  const [releaseHoldVote, setReleaseHoldVote] = useState<ReleaseHoldVoteState>(
    IDLE_RELEASE_HOLD_VOTE,
  )

  const restingRef = useRef<Placement[] | null>(null)
  const builtRef = useRef(built)
  const playerRef = useRef(player)
  const peerNamesRef = useRef(peerNames)
  const fallbackNameRef = useRef(fallbackPlayerName)
  const applyPresenceRef = useRef(applyPresence)
  const localDragRef = useRef<LocalDrag | null>(null)
  const holdingsRef = useRef<HeldGroup[]>([])
  const remoteCursorRef = useRef(
    new Map<string, { x: number; y: number; hide: boolean }>(),
  )
  /** Last authoritative cursor from Tick or PoseSnapshot (for stale parking). */
  const authoritativeWireRef = useRef(
    new Map<string, { x: number; y: number; hide: boolean }>(),
  )
  /** Server-flagged mover ingress stall (observer stream can still be on time). */
  const remoteMotionStaleRef = useRef(new Map<string, boolean>())
  const remoteHeldRef = useRef(new Map<string, RemoteHeld>())
  const remoteCursorSmoothRef = useRef(new Map<string, MousePathSmoother>())
  const remotePresentationRef = useRef(
    new Map<string, RemotePresentationPhase>(),
  )
  /** Server-authoritative lag for remote cursor/held (Welcome); fallback until join. */
  const presentationDelayMsRef = useRef(100)
  const claimCounter = useRef(1n)
  const mergeCounter = useRef(1n)
  const sessionRef = useRef<GameSyncSession | null>(null)
  const votes = useGameWorldVotes(sessionRef)
  const {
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
  } = votes

  const api = useRef<SyncApi>({
    reportPointer: () => {},
    reportPointerGone: () => {},
    reportDrag: () => {},
    reportRotate: () => {},
    reportDragEnd: () => {},
    reportDragCancel: () => {},
  })

  useEffect(() => {
    builtRef.current = built
    playerRef.current = player
    peerNamesRef.current = peerNames
    fallbackNameRef.current = fallbackPlayerName
    applyPresenceRef.current = applyPresence
  }, [built, player, peerNames, fallbackPlayerName, applyPresence])

  useEffect(() => {
    if (!built || !play || joinGeneration < 1) return
    return runWorldSession({
      sessionId,
      playerId: player.id,
      board,
      play,
      built,
      setTransport,
      setView,
      setCursors,
      setRaisedGroups,
      setWireTracks,
      setYieldNonce,
      setRttMs,
      setLinkStallSeconds,
      setUntangleVote,
      setUntangleAnimating,
      setHolds,
      setWon,
      setServerTimeMs,
      setReleaseHoldVote,
      setFixEdgeVote,
      setEdgeFixed,
      setEdgeGroup,
      wireTraceBuffer,
      restingRef,
      builtRef,
      playerRef,
      peerNamesRef,
      fallbackNameRef,
      applyPresenceRef,
      localDragRef,
      holdingsRef,
      remoteCursorRef,
      authoritativeWireRef,
      remoteMotionStaleRef,
      remoteHeldRef,
      remoteCursorSmoothRef,
      remotePresentationRef,
      presentationDelayMsRef,
      claimCounter,
      mergeCounter,
      sessionRef,
      api,
    })
  }, [
    sessionId,
    player.id,
    play,
    board,
    built,
    joinGeneration,
    setTransport,
    wireTraceBuffer,
    setUntangleVote,
    setUntangleAnimating,
    setFixEdgeVote,
    setEdgeFixed,
    setEdgeGroup,
  ])

  const reportPointer = useCallback((x: number, y: number) => {
    api.current.reportPointer(x, y)
  }, [])
  const reportPointerGone = useCallback(() => {
    api.current.reportPointerGone()
  }, [])
  const reportDrag = useCallback(
    (placements: Placement[], anchorId: string) => {
      api.current.reportDrag(placements, anchorId)
    },
    [],
  )
  const reportRotate = useCallback((anchorId: string, quarterTurns: number) => {
    api.current.reportRotate(anchorId, quarterTurns)
  }, [])
  const reportDragEnd = useCallback((placements: Placement[]) => {
    api.current.reportDragEnd(placements)
  }, [])
  const reportDragCancel = useCallback(() => {
    api.current.reportDragCancel()
  }, [])
  const requestReleaseHold = useCallback(
    (groupId: number, anchorPieceIndex: number) => {
      sessionRef.current?.sendRequestReleaseHold(groupId, anchorPieceIndex)
    },
    [],
  )
  const castReleaseHoldVote = useCallback((approve: boolean) => {
    sessionRef.current?.sendCastReleaseHoldVote(approve)
  }, [])
  const vetoReleaseHold = useCallback((approve: boolean) => {
    sessionRef.current?.sendVetoReleaseHold(approve)
  }, [])
  return {
    placements: view,
    cursors,
    raisedGroups,
    masterId: null,
    yieldNonce,
    transport,
    rttMs,
    linkStallSeconds,
    reportPointer,
    reportPointerGone,
    reportDrag,
    reportRotate,
    reportDragEnd,
    reportDragCancel,
    wireTracks,
    untangleVote,
    untangleAnimating,
    requestUntangle,
    castUntangleVote,
    vetoUntangle,
    setUntangleVoteConfig,
    holds,
    won,
    serverTimeMs,
    releaseHoldVote,
    requestReleaseHold,
    castReleaseHoldVote,
    vetoReleaseHold,
    fixEdgeVote,
    edgeFixed,
    edgeGroup,
    requestFixEdge,
    castFixEdgeVote,
    vetoFixEdge,
  }
}
