import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { create } from '@bufbuild/protobuf'
import {
  GameEvent_Kind,
  TickSchema,
  type ClaimResult,
  type GameEvent,
  type HeldGroup,
  type MergeResult,
  type PresenceUpdate,
  TransportKind,
  type PlayerPose,
  type PoseFanout,
  type PoseSnapshot,
  type Tick,
  type Welcome,
} from '../network/gen/game_pb.ts'
import {
  event,
  flushOtelTraces,
  getServerSessionElapsedMs,
  PLAYER_ID_ATTR,
  SESSION_ID_ATTR,
  setPlayTransport,
} from '../otel/index.ts'
import {
  documentHasFocus,
  playWindowInactive,
  subscribeTabVisibility,
  tabIsHidden,
  tabVisibilityState,
} from '../core/tabVisibility.ts'
import {
  startPlayUnfocusedKeepalive,
  stopPlayUnfocusedKeepalive,
} from '../core/playUnfocusedKeepalive.ts'
import { isDevModeEnabled } from '../core/devMode.ts'
import { SESSION_ELAPSED_MS_ATTR } from '../otel/attrs.ts'
import type { TickWireMeta } from '../network/syncSession.ts'
import { buildPuzzle } from '../jigsaw/index.ts'
import { scatterPieces, type Placement } from '../world/placement/index.ts'
import type { PuzzleSetup } from './session.ts'
import {
  applyTickBoard,
  boardJsonToPlacements,
  placementsToFinalPoses,
  pieceWireRevIsStale,
  syncPieceRevsFromSnapshot,
  type RelayBoardApplyContext,
} from './applyTick.ts'
import {
  createRelayBoardGuard,
  noteRelayLocalRelease,
  reconcileRelayPendingCommits,
  relayWireBoardRevStale,
  resetRelayBoardGuard,
} from './relayBoardGuard.ts'
import type { BoardSnapshotJson, PlayEndpoints } from '../network/gameClient.ts'
import { MousePathSmoother } from '../world/mousePathSmoother/index.ts'
import { packetToSample, sampleToPacket } from './motionCodec.ts'
import { dequantize } from '../world/motion/index.ts'
import { GameSyncSession } from '../network/syncSession.ts'

import type { LocalDrag, RemoteCursor, SyncApi } from '../world/models.ts'
import {
  recordServerTickApplied,
  recordServerTickDropped,
} from '../dev/tickIngressStats.ts'
import { createLocalInputApi } from '../world/localInput/index.ts'
import { idFromIndex, pieceIndex } from '../world/groups/index.ts'
import {
  activeProfileFromWelcome,
  createRemoteSyncDriver,
  type RemoteSyncDriver,
} from '../world/remoteSync/driver.ts'
import {
  profilesMatch,
  readLocalWorldSyncProfile,
} from '../world/syncProfile.ts'
import type { RemotePresentationPhase } from '../world/models.ts'
import {
  boardsEqual,
  composePaintFrame,
  cursorsEqual,
  sameStrings,
} from '../world/paintState/index.ts'
import {
  emitPiecePoseJumpIfNeeded,
  emitRemoteReleaseTickEdges,
  type PaintedPieceOtelSample,
} from '../world/presentationOtel.ts'
import {
  recordWireTraceSamples,
  WireTraceBuffer,
  type WireTraceTrack,
} from '../world/wireTraceBuffer.ts'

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
    players: { playerId: string; displayName: string; online: boolean }[],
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
  reportPointer: (x: number, y: number) => void
  reportPointerGone: () => void
  reportDrag: (placements: Placement[], anchorId: string) => void
  reportDragEnd: (placements: Placement[]) => void
  reportDragCancel: () => void
  wireTracks: readonly WireTraceTrack[]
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
  const wireTraceBuffer = useMemo(() => new WireTraceBuffer(), [])
  const [wireTracks, setWireTracks] = useState<readonly WireTraceTrack[]>([])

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
  const remoteHeldRef = useRef(
    new Map<
      string,
      {
        anchorId: string
        group: string
        members: string[]
        offsetX: number
        offsetY: number
      }
    >(),
  )
  const remoteCursorSmoothRef = useRef(new Map<string, MousePathSmoother>())
  const remotePresentationRef = useRef(
    new Map<string, RemotePresentationPhase>(),
  )
  /** Server-authoritative lag for remote cursor/held (Welcome); fallback until join. */
  const presentationDelayMsRef = useRef(100)
  const claimCounter = useRef(1n)
  const mergeCounter = useRef(1n)
  const sessionRef = useRef<GameSyncSession | null>(null)

  const api = useRef<SyncApi>({
    reportPointer: () => {},
    reportPointerGone: () => {},
    reportDrag: () => {},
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

    remoteCursorSmoothRef.current.clear()
    remotePresentationRef.current.clear()
    authoritativeWireRef.current.clear()
    remoteMotionStaleRef.current.clear()

    const localSyncPreference = readLocalWorldSyncProfile()
    let remoteSync: RemoteSyncDriver =
      createRemoteSyncDriver(localSyncPreference)

    const initial =
      board && board.pieces.length > 0
        ? boardJsonToPlacements(board, built.cols, built.template)
        : built.template.map((piece) => ({ ...piece }))
    restingRef.current = initial

    let frame = 0
    let closed = false
    let welcomeBoardApplied = false
    let lastAppliedWorldTickId = -1n
    let lastPoseTickId = -1n
    let motionOnDatagram = false
    let lastAppliedBoardRev = -1n
    let lastWorldFreshAtMs = 0
    let lastResyncRequestAtMs = 0
    const WORLD_TICK_STALE_MS = 220
    const WORLD_TICK_STALE_HIDDEN_MS = 2000
    const RESYNC_COOLDOWN_MS = 500
    const worldStreamStaleMs = (now: number) =>
      lastWorldFreshAtMs > 0 &&
      now - lastWorldFreshAtMs >
        (tabIsHidden() || playWindowInactive()
          ? WORLD_TICK_STALE_HIDDEN_MS
          : WORLD_TICK_STALE_MS)

    const maybeRequestResync = (now: number, reason: string) => {
      if (!worldStreamStaleMs(now)) return
      const sess = sessionRef.current
      if (!sess || now - lastResyncRequestAtMs < RESYNC_COOLDOWN_MS) return
      lastResyncRequestAtMs = now
      sess.sendResync(lastAppliedWorldTickId, lastAppliedBoardRev)
      event('networking', 'game_world_stream_stale', {
        [SESSION_ID_ATTR]: sessionId,
        reason,
        staleMs: Math.round(now - lastWorldFreshAtMs),
        tabHidden: tabIsHidden(),
      })
    }
    const lastParkingOtelAt = new Map<string, number>()
    const lastPaintedPieceSample = new Map<string, PaintedPieceOtelSample>()
    const pieceRevByIndex = new Map<number, number>()
    const relayBoardGuard = createRelayBoardGuard()
    const relayBoardApply = (): RelayBoardApplyContext | undefined =>
      remoteSync.profile === 'relay'
        ? {
            localPlayerId: playerRef.current.id,
            pendingLocalCommit: relayBoardGuard.pendingLocalCommit,
          }
        : undefined
    if (board?.pieces.length) {
      syncPieceRevsFromSnapshot(pieceRevByIndex, board.pieces)
      const br = Number(board.boardRev)
      if (Number.isFinite(br) && br >= 0) {
        lastAppliedBoardRev = BigInt(br)
      }
    }
    queueMicrotask(() => {
      if (closed) return
      setView(initial)
    })

    const skipHeldIds = (): Set<string> => {
      const ids = new Set<string>()
      const geo = builtRef.current
      const local = localDragRef.current
      if (local?.claimed) {
        for (const id of local.members) ids.add(id)
      }
      if (geo) {
        for (const holding of holdingsRef.current) {
          for (const idx of holding.memberPieceIndices) {
            ids.add(idFromIndex(idx, geo.cols))
          }
        }
      }
      return ids
    }

    // Resting board only — paint() composes remote holds onto the displayed view.
    // Setting view here would flash the pre-drag pose between ticks (~blink).
    const applyBoard = (placements: Placement[]) => {
      restingRef.current = placements
    }

    let resetDragSender = () => {}

    const absorbAuthoritativeBoard = (
      snapshot: BoardSnapshotJson,
      cols: number,
      template: readonly Placement[],
    ) => {
      applyBoard(boardJsonToPlacements(snapshot, cols, template))
      syncPieceRevsFromSnapshot(pieceRevByIndex, snapshot.pieces)
      const br = Number(snapshot.boardRev)
      if (Number.isFinite(br) && br >= 0) {
        lastAppliedBoardRev = BigInt(br)
      }
    }

    const onWelcome = (welcome: Welcome) => {
      lastAppliedWorldTickId = -1n
      lastPoseTickId = -1n
      motionOnDatagram = welcome.transport === TransportKind.WEBTRANSPORT
      lastAppliedBoardRev = -1n
      pieceRevByIndex.clear()
      resetRelayBoardGuard(relayBoardGuard)
      wireTraceBuffer.clear()
      authoritativeWireRef.current.clear()
      remoteMotionStaleRef.current.clear()
      lastWorldFreshAtMs = 0
      if (isDevModeEnabled()) setWireTracks([])
      const serverProfile = activeProfileFromWelcome(welcome)
      if (!profilesMatch(localSyncPreference, serverProfile)) {
        event('networking', 'game_sync_profile_mismatch', {
          [SESSION_ID_ATTR]: sessionId,
          localProfile: localSyncPreference,
          serverProfile,
        })
      }
      remoteSync = createRemoteSyncDriver(serverProfile)
      presentationDelayMsRef.current = remoteSync.presentationDelayMs(welcome)
      relayWireMetaByPlayer.clear()
      lastRelayTickReceivedAtMs = 0
      remoteCursorSmoothRef.current.clear()
      remotePresentationRef.current.clear()
      lastPaintedPieceSample.clear()
      applyPresenceRef.current(welcome.players)
      holdingsRef.current = [...welcome.holdings]
      if (welcome.board && builtRef.current && !welcomeBoardApplied) {
        welcomeBoardApplied = true
        absorbAuthoritativeBoard(
          {
            boardRev: Number(welcome.board.boardRev),
            pieces: welcome.board.pieces.map((p) => ({
              pieceIndex: p.pieceIndex,
              xQ: p.xQ,
              yQ: p.yQ,
              groupId: p.groupId,
              rev: p.rev,
            })),
          },
          builtRef.current.cols,
          builtRef.current.template,
        )
      }
    }

    const WIRE_DRIFT_OTEL_MIN_MS = 200
    const WIRE_JUMP_OTEL_MIN_MS = 250
    const lastWireHoldDriftAt = new Map<string, number>()
    const lastWireCursorJumpRejectAt = new Map<string, number>()

    type RelayRemoteWireMeta = {
      tickId: bigint
      receivedAtMs: number
      envelopeSessionElapsedMs: number
      serverTimeMs: number
      cursorClientTimeMs?: number
      wireX: number
      wireY: number
      cursorMotionStale: boolean
      heldMotionStale: boolean
    }
    const relayWireMetaByPlayer = new Map<string, RelayRemoteWireMeta>()
    let lastRelayTickReceivedAtMs = 0
    const lastRelayLagAtTick = new Map<string, number>()
    const RELAY_LAG_AT_TICK_MS = 50

    const tickPlayers = (players: readonly PlayerPose[]) =>
      players.map((pose) => ({
        playerId: pose.playerId,
        cursor: pose.cursor ? sampleToPacket(pose.cursor) : null,
        held: pose.held ? sampleToPacket(pose.held) : null,
        heldMemberIndices: pose.heldMemberIndices,
        heldAnchorPieceIndex: pose.heldAnchorPieceIndex,
        heldGroupId: pose.heldGroupId,
        cursorMotionStale: pose.cursorMotionStale,
        heldMotionStale: pose.heldMotionStale,
      }))

    const onTick = (tick: Tick, wire?: TickWireMeta) => {
      const tickNow = performance.now()
      const tid = tick.tickId
      if (lastAppliedWorldTickId >= 0n && tid <= lastAppliedWorldTickId) {
        if (tid < lastAppliedWorldTickId) {
          event('networking', 'game_tick_stale', {
            [SESSION_ID_ATTR]: sessionId,
            tickId: Number(tid),
            lastTickId: Number(lastAppliedWorldTickId),
            boardRev: Number(tick.boardRev),
            pieceDeltaCount: tick.pieceDeltas.length,
            holdingCount: tick.holdings.length,
          })
        }
        recordServerTickDropped(tickNow)
        return
      }
      lastAppliedWorldTickId = tid
      lastWorldFreshAtMs = tickNow

      const boardRev = tick.boardRev
      if (relayWireBoardRevStale(relayBoardGuard, boardRev)) {
        event('networking', 'game_tick_stale', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          lastTickId: Number(lastAppliedWorldTickId),
          lastBoardRev: Number(lastAppliedBoardRev),
          reason: 'relay_pending_board_rev',
          pendingMinBoardRev: Number(relayBoardGuard.minWireBoardRev),
        })
        recordServerTickDropped(tickNow)
        return
      }
      if (
        lastAppliedBoardRev >= 0n &&
        boardRev < lastAppliedBoardRev &&
        !tick.resync
      ) {
        event('networking', 'game_tick_board_regressed', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          lastBoardRev: Number(lastAppliedBoardRev),
          pieceDeltaCount: tick.pieceDeltas.length,
          holdingCount: tick.holdings.length,
        })
        recordServerTickDropped(tickNow)
        return
      }

      const geo = builtRef.current
      const current = restingRef.current
      if (!geo || !current) {
        event('networking', 'game_tick_drop_not_ready', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          hasGeo: Boolean(geo),
          hasBoard: Boolean(current),
          tabHidden: tabIsHidden(),
        })
        recordServerTickDropped(tickNow)
        return
      }
      holdingsRef.current = [...tick.holdings]

      for (const pose of tick.players) {
        if (pose.playerId === playerRef.current.id) continue
        if (
          remotePresentationRef.current.get(pose.playerId)?.kind !== 'holding'
        ) {
          continue
        }
        const frozen = remoteHeldRef.current.get(pose.playerId)
        if (
          !pose.cursor ||
          !pose.held ||
          pose.held.hide ||
          pose.cursor.hide ||
          !frozen
        ) {
          continue
        }
        const cursor = sampleToPacket(pose.cursor)
        const heldPkt = sampleToPacket(pose.held)
        const wireOffsetX = heldPkt.x - cursor.x
        const wireOffsetY = heldPkt.y - cursor.y
        const driftPx = Math.hypot(
          wireOffsetX - frozen.offsetX,
          wireOffsetY - frozen.offsetY,
        )
        if (driftPx < 12) continue
        const last = lastWireHoldDriftAt.get(pose.playerId) ?? 0
        if (tickNow - last < WIRE_DRIFT_OTEL_MIN_MS) continue
        lastWireHoldDriftAt.set(pose.playerId, tickNow)
        event('presentation', 'game_wire_hold_offset_drift', {
          [SESSION_ID_ATTR]: sessionId,
          remotePlayerId: pose.playerId,
          tickId: Number(tick.tickId),
          driftPx: Math.round(driftPx * 10) / 10,
          frozenOffsetX: Math.round(frozen.offsetX * 10) / 10,
          frozenOffsetY: Math.round(frozen.offsetY * 10) / 10,
          wireOffsetX: Math.round(wireOffsetX * 10) / 10,
          wireOffsetY: Math.round(wireOffsetY * 10) / 10,
          wireCursorX: Math.round(cursor.x * 10) / 10,
          wireCursorY: Math.round(cursor.y * 10) / 10,
          wireHeldX: Math.round(heldPkt.x * 10) / 10,
          wireHeldY: Math.round(heldPkt.y * 10) / 10,
        })
      }

      const boardResult = applyTickBoard(
        current,
        tick,
        geo.cols,
        geo.template,
        skipHeldIds(),
        pieceRevByIndex,
        relayBoardApply(),
      )
      if (boardResult.skippedStaleRev > 0) {
        event('networking', 'game_tick_piece_rev_stale', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          skippedPieces: boardResult.skippedStaleRev,
          pieceDeltaCount: tick.pieceDeltas.length,
        })
      }
      if (boardResult.skippedRelayLocal > 0) {
        event('networking', 'game_tick_relay_local_kept', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          keptPieces: boardResult.skippedRelayLocal,
        })
      }
      applyBoard(boardResult.placements)
      if (boardRev > lastAppliedBoardRev) {
        lastAppliedBoardRev = boardRev
      }
      if (remoteSync.profile === 'relay' && tick.pieceDeltas.length > 0) {
        reconcileRelayPendingCommits(
          tick.pieceDeltas,
          playerRef.current.id,
          relayBoardGuard,
          pieceRevByIndex,
        )
        if (boardRev >= relayBoardGuard.minWireBoardRev) {
          relayBoardGuard.minWireBoardRev = 0n
        }
      }

      const heldBeforeTick = remoteHeldRef.current
      const {
        nextCursors,
        nextHeld,
        rejectedWireCursors,
        rejectedWireIngress,
      } = remoteSync.applyTickMaps({
        localPlayerId: playerRef.current.id,
        cols: geo.cols,
        rows: geo.rows,
        resting: boardResult.placements,
        players: motionOnDatagram ? [] : tickPlayers(tick.players),
        feedCursors: !motionOnDatagram,
        holdings: tick.holdings.map((h) => ({
          playerId: h.playerId,
          memberPieceIndices: h.memberPieceIndices,
          anchorPieceIndex: h.anchorPieceIndex,
          groupId: h.groupId,
        })),
        prevCursors: remoteCursorRef.current,
        prevHeld: remoteHeldRef.current,
        cursorSmooth: remoteCursorSmoothRef.current,
        presentation: remotePresentationRef.current,
        presentationDelayMs: presentationDelayMsRef.current,
        nowMs: tickNow,
      })
      emitRemoteReleaseTickEdges({
        sessionId,
        syncProfile: remoteSync.profile,
        tickId: Number(tid),
        boardRev: Number(boardRev),
        prevHeld: heldBeforeTick,
        nextHeld,
        presentation: remotePresentationRef.current,
        resting: boardResult.placements,
      })
      if (isDevModeEnabled()) {
        const heldByPlayer = new Map<string, { x: number; y: number }>()
        for (const pose of tick.players) {
          if (pose.playerId === playerRef.current.id) continue
          if (!pose.held || pose.held.hide) continue
          const pkt = sampleToPacket(pose.held)
          heldByPlayer.set(pose.playerId, { x: pkt.x, y: pkt.y })
        }
        recordWireTraceSamples({
          buffer: wireTraceBuffer,
          localPlayerId: playerRef.current.id,
          cols: geo.cols,
          wireCursors: nextCursors,
          heldByPlayer,
          pieceDeltas: tick.pieceDeltas.map((p) => ({
            pieceIndex: p.pieceIndex,
            xQ: p.xQ,
            yQ: p.yQ,
            rev: p.rev,
          })),
          pieceRevIsStale: (pieceIndex, rev) =>
            pieceWireRevIsStale(pieceRevByIndex, pieceIndex, rev),
          nowMs: tickNow,
        })
        setWireTracks(wireTraceBuffer.snapshot())
      }

      for (const ingress of rejectedWireIngress) {
        const last =
          lastWireCursorJumpRejectAt.get(`ingress:${ingress.playerId}`) ?? 0
        if (tickNow - last < WIRE_JUMP_OTEL_MIN_MS) continue
        lastWireCursorJumpRejectAt.set(`ingress:${ingress.playerId}`, tickNow)
        event('networking', 'game_wire_cursor_tick_rejected', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          remotePlayerId: ingress.playerId,
          jumpPx: Math.round(ingress.jumpPx * 10) / 10,
          prevX: Math.round(ingress.prevX * 10) / 10,
          prevY: Math.round(ingress.prevY * 10) / 10,
          wireX: Math.round(ingress.wireX * 10) / 10,
          wireY: Math.round(ingress.wireY * 10) / 10,
        })
      }

      for (const reject of rejectedWireCursors) {
        const last = lastWireCursorJumpRejectAt.get(reject.playerId) ?? 0
        if (tickNow - last < WIRE_JUMP_OTEL_MIN_MS) continue
        lastWireCursorJumpRejectAt.set(reject.playerId, tickNow)
        const attrs = {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          remotePlayerId: reject.playerId,
          presentationPhase: reject.phase,
          jumpPx: Math.round(reject.jumpPx * 10) / 10,
          paintedX: Math.round(reject.paintedX * 10) / 10,
          paintedY: Math.round(reject.paintedY * 10) / 10,
          wireX: Math.round(reject.wireX * 10) / 10,
          wireY: Math.round(reject.wireY * 10) / 10,
        }
        event(
          'presentation',
          reject.resync
            ? 'game_wire_cursor_tracking_resync'
            : 'game_wire_cursor_jump_rejected',
          attrs,
        )
      }
      remoteCursorRef.current = nextCursors
      remoteHeldRef.current = nextHeld
      for (const [id, wire] of nextCursors) {
        if (!wire.hide) authoritativeWireRef.current.set(id, wire)
      }
      if (remoteSync.usesRepairedPresentation) {
        remoteMotionStaleRef.current.clear()
        for (const pose of tick.players) {
          if (pose.playerId === playerRef.current.id) continue
          if (pose.cursorMotionStale) {
            remoteMotionStaleRef.current.set(pose.playerId, true)
          }
        }
      }

      if (remoteSync.profile === 'relay' && wire) {
        const envelopeSessionElapsedMs = Number(wire.sessionElapsedMs)
        const serverTimeMs = Number(wire.serverTimeMs)
        const interArrivalMs =
          lastRelayTickReceivedAtMs > 0
            ? Math.round(tickNow - lastRelayTickReceivedAtMs)
            : undefined
        lastRelayTickReceivedAtMs = tickNow
        event('networking', 'game_relay_tick_ingress', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          interArrivalMs,
          [SESSION_ELAPSED_MS_ATTR]: envelopeSessionElapsedMs,
          serverTimeMs,
          playerPoseCount: tick.players.length,
        })

        for (const pose of tick.players) {
          if (pose.playerId === playerRef.current.id) continue
          if (!pose.cursor || pose.cursor.hide) continue
          const pkt = sampleToPacket(pose.cursor)
          relayWireMetaByPlayer.set(pose.playerId, {
            tickId: tid,
            receivedAtMs: wire.receivedAtMs,
            envelopeSessionElapsedMs,
            serverTimeMs,
            cursorClientTimeMs: pose.cursor.clientTimeMs || undefined,
            wireX: pkt.x,
            wireY: pkt.y,
            cursorMotionStale: pose.cursorMotionStale,
            heldMotionStale: pose.heldMotionStale,
          })
          event('networking', 'game_relay_wire_cursor', {
            [SESSION_ID_ATTR]: sessionId,
            tickId: Number(tid),
            remotePlayerId: pose.playerId,
            [SESSION_ELAPSED_MS_ATTR]: envelopeSessionElapsedMs,
            serverTimeMs,
            cursorClientTimeMs: pose.cursor.clientTimeMs || undefined,
            wireX: Math.round(pkt.x * 10) / 10,
            wireY: Math.round(pkt.y * 10) / 10,
            cursorMotionStale: pose.cursorMotionStale,
            heldMotionStale: pose.heldMotionStale,
          })

          const prevWireMeta = relayWireMetaByPlayer.get(pose.playerId)
          const wireCursorStaleMs = prevWireMeta
            ? Math.round(tickNow - prevWireMeta.receivedAtMs)
            : undefined

          if (playWindowInactive()) {
            const lagKey = `cursor_at_tick:${pose.playerId}`
            const lastLag = lastRelayLagAtTick.get(lagKey) ?? 0
            if (tickNow - lastLag >= RELAY_LAG_AT_TICK_MS) {
              lastRelayLagAtTick.set(lagKey, tickNow)
              const smooth = remoteCursorSmoothRef.current.get(pose.playerId)
              const painted = smooth?.paintedPose()
              const wirePaintGapPx = painted
                ? Math.round(
                    Math.hypot(pkt.x - painted.x, pkt.y - painted.y) * 10,
                  ) / 10
                : undefined
              const sessionNow = getServerSessionElapsedMs(tickNow)
              const msSinceWireApply = wireCursorStaleMs
              const sessionElapsedSinceWireMs =
                sessionNow !== null
                  ? Math.round(sessionNow - envelopeSessionElapsedMs)
                  : undefined
              event('presentation', 'game_relay_observer_lag', {
                kind: 'cursor_at_tick',
                [SESSION_ID_ATTR]: sessionId,
                remotePlayerId: pose.playerId,
                tickId: Number(tid),
                msSinceWireApply,
                sessionElapsedSinceWireMs,
                wireClientTimeMs: pose.cursor.clientTimeMs || undefined,
                wireApplySessionElapsedMs: envelopeSessionElapsedMs,
                paintSessionElapsedMs: sessionNow ?? undefined,
                wireX: Math.round(pkt.x * 10) / 10,
                wireY: Math.round(pkt.y * 10) / 10,
                paintedX: painted ? Math.round(painted.x * 10) / 10 : undefined,
                paintedY: painted ? Math.round(painted.y * 10) / 10 : undefined,
                wirePaintGapPx,
                wireCursorStaleMs,
                cursorMotionStale: pose.cursorMotionStale,
                heldMotionStale: pose.heldMotionStale,
              })
            }
          }
        }
      }
      recordServerTickApplied(tickNow)
    }

    const onPoseSnapshot = (snap: PoseSnapshot) => {
      const snapNow = performance.now()
      const geo = builtRef.current
      const current = restingRef.current
      if (!geo || !current) return

      const tid = snap.tickId
      const boardRev = snap.boardRev
      if (lastAppliedWorldTickId >= 0n && tid <= lastAppliedWorldTickId) {
        if (tid < lastAppliedWorldTickId) {
          event('networking', 'game_pose_snapshot_stale', {
            [SESSION_ID_ATTR]: sessionId,
            tickId: Number(tid),
            boardRev: Number(boardRev),
            lastTickId: Number(lastAppliedWorldTickId),
            lastBoardRev: Number(lastAppliedBoardRev),
            reason: 'tick',
          })
        }
        return
      }
      if (lastAppliedBoardRev >= 0n && boardRev < lastAppliedBoardRev) {
        event('networking', 'game_pose_snapshot_stale', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          lastTickId: Number(lastAppliedWorldTickId),
          lastBoardRev: Number(lastAppliedBoardRev),
          reason: 'board_rev',
        })
        return
      }
      if (relayWireBoardRevStale(relayBoardGuard, boardRev)) {
        event('networking', 'game_pose_snapshot_stale', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          lastTickId: Number(lastAppliedWorldTickId),
          lastBoardRev: Number(lastAppliedBoardRev),
          reason: 'relay_pending_board_rev',
          pendingMinBoardRev: Number(relayBoardGuard.minWireBoardRev),
        })
        return
      }

      lastAppliedWorldTickId = tid
      lastWorldFreshAtMs = snapNow

      holdingsRef.current = [...snap.holdings]

      remoteMotionStaleRef.current.clear()
      for (const pose of snap.players) {
        if (pose.playerId === playerRef.current.id) continue
        if (pose.cursorMotionStale) {
          remoteMotionStaleRef.current.set(pose.playerId, true)
        }
      }

      const pseudoTick = create(TickSchema, {
        tickId: tid,
        boardRev,
        pieceDeltas: snap.pieces,
        holdings: snap.holdings,
        players: snap.players,
        resync: true,
      })
      const boardResult = applyTickBoard(
        current,
        pseudoTick,
        geo.cols,
        geo.template,
        skipHeldIds(),
        pieceRevByIndex,
        relayBoardApply(),
      )
      applyBoard(boardResult.placements)
      if (boardRev > lastAppliedBoardRev) {
        lastAppliedBoardRev = boardRev
      }
      if (remoteSync.profile === 'relay') {
        reconcileRelayPendingCommits(
          snap.pieces,
          playerRef.current.id,
          relayBoardGuard,
          pieceRevByIndex,
        )
        if (boardRev >= relayBoardGuard.minWireBoardRev) {
          relayBoardGuard.minWireBoardRev = 0n
        }
      }
      if (boardResult.skippedStaleRev > 0) {
        event('networking', 'game_pose_snapshot_piece_rev_stale', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          skippedPieces: boardResult.skippedStaleRev,
        })
      }
      if (boardResult.skippedRelayLocal > 0) {
        event('networking', 'game_pose_snapshot_relay_local_kept', {
          [SESSION_ID_ATTR]: sessionId,
          tickId: Number(tid),
          boardRev: Number(boardRev),
          keptPieces: boardResult.skippedRelayLocal,
        })
      }

      const heldBeforeSnap = remoteHeldRef.current
      const snapshotPosesLive = !(
        motionOnDatagram &&
        lastPoseTickId >= 0n &&
        tid < lastPoseTickId
      )
      if (snapshotPosesLive) lastPoseTickId = tid
      const { nextCursors, nextHeld } = remoteSync.applyTickMaps({
        localPlayerId: playerRef.current.id,
        cols: geo.cols,
        rows: geo.rows,
        resting: boardResult.placements,
        players: snapshotPosesLive ? tickPlayers(snap.players) : [],
        feedCursors: snapshotPosesLive,
        holdings: snap.holdings.map((h) => ({
          playerId: h.playerId,
          memberPieceIndices: h.memberPieceIndices,
          anchorPieceIndex: h.anchorPieceIndex,
          groupId: h.groupId,
        })),
        prevCursors: remoteCursorRef.current,
        prevHeld: remoteHeldRef.current,
        cursorSmooth: remoteCursorSmoothRef.current,
        presentation: remotePresentationRef.current,
        presentationDelayMs: presentationDelayMsRef.current,
        nowMs: snapNow,
      })
      emitRemoteReleaseTickEdges({
        sessionId,
        syncProfile: remoteSync.profile,
        tickId: Number(tid),
        boardRev: Number(boardRev),
        prevHeld: heldBeforeSnap,
        nextHeld,
        presentation: remotePresentationRef.current,
        resting: boardResult.placements,
      })
      remoteCursorRef.current = nextCursors
      remoteHeldRef.current = nextHeld
      for (const [id, wire] of nextCursors) {
        if (!wire.hide) authoritativeWireRef.current.set(id, wire)
      }

      event('networking', 'game_pose_snapshot', {
        [SESSION_ID_ATTR]: sessionId,
        tickId: Number(snap.tickId),
        boardRev: Number(snap.boardRev),
        playerCount: snap.players.length,
        pieceCount: snap.pieces.length,
        holdingCount: snap.holdings.length,
      })
    }

    const onPoseFanout = (fanout: PoseFanout) => {
      if (lastPoseTickId >= 0n && fanout.tickId < lastPoseTickId) return
      const geo = builtRef.current
      const resting = restingRef.current
      if (!geo || !resting) return
      lastPoseTickId = fanout.tickId
      const now = performance.now()
      const { nextCursors, nextHeld } = remoteSync.applyTickMaps({
        localPlayerId: playerRef.current.id,
        cols: geo.cols,
        rows: geo.rows,
        resting,
        players: tickPlayers(fanout.players),
        holdings: holdingsRef.current.map((h) => ({
          playerId: h.playerId,
          memberPieceIndices: h.memberPieceIndices,
          anchorPieceIndex: h.anchorPieceIndex,
          groupId: h.groupId,
        })),
        prevCursors: remoteCursorRef.current,
        prevHeld: remoteHeldRef.current,
        cursorSmooth: remoteCursorSmoothRef.current,
        presentation: remotePresentationRef.current,
        presentationDelayMs: presentationDelayMsRef.current,
        nowMs: now,
      })
      remoteCursorRef.current = nextCursors
      remoteHeldRef.current = nextHeld
      for (const [id, wire] of nextCursors) {
        if (!wire.hide) authoritativeWireRef.current.set(id, wire)
      }
      if (remoteSync.usesRepairedPresentation) {
        remoteMotionStaleRef.current.clear()
        for (const pose of fanout.players) {
          if (pose.playerId === playerRef.current.id) continue
          if (pose.cursorMotionStale) {
            remoteMotionStaleRef.current.set(pose.playerId, true)
          }
        }
      }
    }

    const onClaimResult = (result: ClaimResult) => {
      const held = localDragRef.current
      if (!held || held.claimId !== result.clientClaimId) return
      if (!result.accepted || result.grantedPieceIndices.length === 0) {
        event('piece-logic', 'game_claim_denied_local', {
          [SESSION_ID_ATTR]: sessionId,
          clientClaimId: Number(result.clientClaimId),
          denied: result.deniedPieceIndices.length,
        })
        localDragRef.current = null
        resetDragSender()
        setYieldNonce((n) => n + 1)
        return
      }
      held.claimed = true
    }

    const onMergeResult = (result: MergeResult) => {
      if (!result.accepted) {
        event('piece-logic', 'game_merge_denied_local', {
          [SESSION_ID_ATTR]: sessionId,
          clientMergeId: Number(result.clientMergeId),
          rejectReason: result.rejectReason || undefined,
        })
        setYieldNonce((n) => n + 1)
        return
      }
      // Prefer the merge board snapshot so a stale tick cannot un-join locally
      // before the server's next grouped delta arrives.
      if (result.board && builtRef.current) {
        absorbAuthoritativeBoard(
          {
            boardRev: Number(result.board.boardRev),
            pieces: result.board.pieces.map((p) => ({
              pieceIndex: p.pieceIndex,
              xQ: p.xQ,
              yQ: p.yQ,
              groupId: p.groupId,
              rev: p.rev,
            })),
          },
          builtRef.current.cols,
          builtRef.current.template,
        )
      }
    }

    const onPresence = (presence: PresenceUpdate) => {
      applyPresenceRef.current(presence.players)
      for (const id of presence.removedPlayerIds) {
        remoteCursorRef.current.delete(id)
        authoritativeWireRef.current.delete(id)
        remoteMotionStaleRef.current.delete(id)
        remoteCursorSmoothRef.current.delete(id)
        remoteHeldRef.current.delete(id)
        remotePresentationRef.current.delete(id)
      }
    }

    const onGameEvent = (gameEvent: GameEvent) => {
      if (gameEvent.kind === GameEvent_Kind.FORCE_RELEASE) {
        event('piece-logic', 'game_force_release', {
          [SESSION_ID_ATTR]: sessionId,
        })
        localDragRef.current = null
        resetDragSender()
        setYieldNonce((n) => n + 1)
      }
      if (gameEvent.board && builtRef.current) {
        absorbAuthoritativeBoard(
          {
            boardRev: Number(gameEvent.board.boardRev),
            pieces: gameEvent.board.pieces.map((p) => ({
              pieceIndex: p.pieceIndex,
              xQ: p.xQ,
              yQ: p.yQ,
              groupId: p.groupId,
              rev: p.rev,
            })),
          },
          builtRef.current.cols,
          builtRef.current.template,
        )
      }
    }

    const session = new GameSyncSession(
      sessionId,
      player.id,
      {
        onWelcome,
        onTick,
        onPoseSnapshot,
        onPoseFanout,
        onClaimResult,
        onMergeResult,
        onPresence,
        onGameEvent,
        onHeartbeatAck: (rtt) => setRttMs(rtt),
        onClose: () => {
          if (closed) return
          setTransport(null)
        },
      },
      { coalesceHiddenTicks: remoteSync.profile === 'relay' },
    )
    sessionRef.current = session
    const stopRelayKeepalive =
      remoteSync.profile === 'relay' ? startPlayUnfocusedKeepalive() : undefined

    void session
      .connect(play)
      .then(() => {
        if (closed) {
          session.close()
          return
        }
        const kind = session.transportKind
        setTransport(kind)
        event('networking', 'game_world_ready', {
          [SESSION_ID_ATTR]: sessionId,
          [PLAYER_ID_ATTR]: player.id,
          transport: kind ?? 'none',
          boardPieces: board?.pieces.length ?? 0,
        })
      })
      .catch((err: unknown) => {
        if (closed) return
        const message = err instanceof Error ? err.message : String(err)
        event('networking', 'game_world_connect_failed', {
          [SESSION_ID_ATTR]: sessionId,
          [PLAYER_ID_ATTR]: player.id,
          message,
        })
        setTransport(null)
      })

    const lastRemoteCursorOtelAt = new Map<string, number>()
    const lastRemotePieceOtelAt = new Map<string, number>()
    const lastGlueBreakOtelAt = new Map<string, number>()
    const lastCursorStuckOtelAt = new Map<string, number>()
    const cursorStuckSample = new Map<
      string,
      { x: number; y: number; sinceMs: number }
    >()
    const CURSOR_OTEL_MIN_MS = 50
    const PIECE_SETTLE_OTEL_MIN_MS = 16
    const PIECE_POSE_JUMP_MIN_PX = 2.5
    const CURSOR_STUCK_GAP_PX = 96
    const CURSOR_STUCK_MIN_MS = 450
    const GLUE_BREAK_MIN_PX = 24
    const GLUE_BREAK_OTEL_MIN_MS = 400
    const lastRelayUplinkOtelAt = { value: 0 }
    const lastRelayObserverLagOtelAt = new Map<string, number>()

    const input = createLocalInputApi(
      sessionId,
      {
        sendCursor: (packet) => {
          const sample = packetToSample(packet)
          session.sendCursor(sample)
          if (remoteSync.profile !== 'relay' || packet.hide) return
          const now = performance.now()
          if (now - lastRelayUplinkOtelAt.value < CURSOR_OTEL_MIN_MS) return
          lastRelayUplinkOtelAt.value = now
          const sessionElapsed = getServerSessionElapsedMs(now)
          event('input', 'game_relay_cursor_uplink', {
            [SESSION_ID_ATTR]: sessionId,
            [PLAYER_ID_ATTR]: playerRef.current.id,
            x: Math.round(dequantize(sample.xQ) * 10) / 10,
            y: Math.round(dequantize(sample.yQ) * 10) / 10,
            clientTimeMs: sample.clientTimeMs,
            ...(sessionElapsed !== null
              ? { [SESSION_ELAPSED_MS_ATTR]: sessionElapsed }
              : {}),
          })
        },
        sendClaim: (indices, anchor, claimId) =>
          session.sendClaim(indices, anchor, claimId),
        sendMerge: (input) => session.sendMerge(input),
        sendMoveHeld: (input) => {
          const motion = packetToSample(input.packet)
          session.sendMoveHeld({
            anchorPieceIndex: input.anchorPieceIndex,
            groupId: input.groupId,
            members: input.members,
            motion,
          })
          if (remoteSync.profile !== 'relay' || input.packet.hide) return
          const now = performance.now()
          if (now - lastRelayUplinkOtelAt.value < CURSOR_OTEL_MIN_MS) return
          lastRelayUplinkOtelAt.value = now
          const sessionElapsed = getServerSessionElapsedMs(now)
          event('input', 'game_relay_held_uplink', {
            [SESSION_ID_ATTR]: sessionId,
            [PLAYER_ID_ATTR]: playerRef.current.id,
            anchorPieceIndex: input.anchorPieceIndex,
            heldX: Math.round(dequantize(motion.xQ) * 10) / 10,
            heldY: Math.round(dequantize(motion.yQ) * 10) / 10,
            clientTimeMs: motion.clientTimeMs,
            ...(sessionElapsed !== null
              ? { [SESSION_ELAPSED_MS_ATTR]: sessionElapsed }
              : {}),
          })
        },
        sendRelease: (placements, memberIds) => {
          const geo = builtRef.current
          if (!geo) return
          const pieceIndices = memberIds
            .map((id) => pieceIndex(id, geo.cols, geo.rows))
            .filter((v): v is number => v !== null)
          let pendingMinBoardRev: number | undefined
          if (remoteSync.profile === 'relay' && pieceIndices.length > 0) {
            pendingMinBoardRev = Number(
              noteRelayLocalRelease(
                relayBoardGuard,
                pieceIndices,
                lastAppliedBoardRev,
              ),
            )
            for (const idx of pieceIndices) {
              const prev = pieceRevByIndex.get(idx) ?? 0
              pieceRevByIndex.set(idx, prev + 1)
            }
          }
          event('piece-logic', 'game_release_send', {
            [SESSION_ID_ATTR]: sessionId,
            memberCount: memberIds.length,
            lastWorldTickId:
              lastAppliedWorldTickId >= 0n
                ? Number(lastAppliedWorldTickId)
                : undefined,
            lastBoardRev:
              lastAppliedBoardRev >= 0n
                ? Number(lastAppliedBoardRev)
                : undefined,
            pendingMinBoardRev,
          })
          session.sendRelease(
            placementsToFinalPoses(placements, geo.cols, geo.rows, memberIds),
          )
        },
        sendReleaseEmpty: () => session.sendRelease([]),
      },
      {
        built: () => builtRef.current,
        resting: () => restingRef.current,
        localDrag: {
          get: () => localDragRef.current,
          set: (value) => {
            localDragRef.current = value
          },
        },
        playerId: () => playerRef.current.id,
        applyBoard,
      },
      { claim: claimCounter, merge: mergeCounter },
      remoteSync.profile === 'relay'
        ? {
            cursorMotion: {
              tolerancePx: 0.5,
              minGapMs: 0,
              maxGapMs: 32,
            },
            relayCursorUplink: true,
          }
        : undefined,
    )
    resetDragSender = input.resetDragSender
    api.current = input.api

    let lastPaintAt = performance.now()
    const paint = () => {
      if (closed) return
      const geo = builtRef.current
      const resting = restingRef.current
      if (!geo || !resting) return

      const now = performance.now()
      const dtSec = (now - lastPaintAt) / 1000
      lastPaintAt = now

      sessionRef.current?.flushHiddenCoalescedTicksIfDue(now)

      maybeRequestResync(now, 'paint')

      if (remoteSync.usesRepairedPresentation) {
        const streamStale = worldStreamStaleMs(now)

        const shouldPark = (playerId: string) =>
          streamStale || Boolean(remoteMotionStaleRef.current.get(playerId))

        for (const [id, phase] of remotePresentationRef.current) {
          if (phase.kind !== 'tracking' && phase.kind !== 'holding') continue
          if (!shouldPark(id)) continue
          const auth =
            authoritativeWireRef.current.get(id) ??
            remoteCursorRef.current.get(id)
          const smooth = remoteCursorSmoothRef.current.get(id)
          if (!auth || auth.hide || !smooth) continue
          const painted = smooth.paintedPose()
          if (!painted) continue
          remotePresentationRef.current.set(id, {
            kind: 'parking',
            parkX: (painted.x + auth.x) / 2,
            parkY: (painted.y + auth.y) / 2,
            wireX: auth.x,
            wireY: auth.y,
          })
          const lastPark = lastParkingOtelAt.get(id) ?? 0
          if (now - lastPark >= WORLD_TICK_STALE_MS) {
            lastParkingOtelAt.set(id, now)
            event('presentation', 'game_presentation_parking', {
              [SESSION_ID_ATTR]: sessionId,
              remotePlayerId: id,
              staleMs: Math.round(now - lastWorldFreshAtMs),
              serverMotionStale: Boolean(remoteMotionStaleRef.current.get(id)),
              streamStale,
              parkX: Math.round(((painted.x + auth.x) / 2) * 10) / 10,
              parkY: Math.round(((painted.y + auth.y) / 2) * 10) / 10,
              wireX: Math.round(auth.x * 10) / 10,
              wireY: Math.round(auth.y * 10) / 10,
              paintedX: Math.round(painted.x * 10) / 10,
              paintedY: Math.round(painted.y * 10) / 10,
            })
          }
        }

        for (const [id, phase] of remotePresentationRef.current) {
          if (phase.kind !== 'parking') continue
          if (shouldPark(id)) continue
          remotePresentationRef.current.set(
            id,
            remoteHeldRef.current.has(id)
              ? { kind: 'holding' }
              : { kind: 'tracking' },
          )
        }
      }

      const local = localDragRef.current
      const frame = composePaintFrame({
        resting,
        remoteCursors: remoteCursorRef.current,
        remoteCursorSmooth: remoteCursorSmoothRef.current,
        remoteHeld: remoteHeldRef.current,
        presentation: remotePresentationRef.current,
        localClaimedGroup: local?.claimed ? local.group : null,
        peerNames: peerNamesRef.current,
        fallbackName: fallbackNameRef.current,
        dtSec,
        now,
      })

      for (const pe of frame.presentationEvents) {
        event('presentation', 'game_presentation_phase', {
          [SESSION_ID_ATTR]: sessionId,
          remotePlayerId: pe.playerId,
          syncProfile: remoteSync.profile,
          phase: pe.name,
          gapPx: Math.round(pe.gapPx * 10) / 10,
        })
      }

      for (const pose of frame.remoteCursorPoses) {
        const wire = remoteCursorRef.current.get(pose.id)
        if (wire && !wire.hide) {
          const gapPx = Math.hypot(wire.x - pose.x, wire.y - pose.y)
          const sample = cursorStuckSample.get(pose.id)
          const paintedStill =
            sample && Math.hypot(sample.x - pose.x, sample.y - pose.y) < 1.5
          if (gapPx >= CURSOR_STUCK_GAP_PX && paintedStill && sample) {
            const stuckMs = now - sample.sinceMs
            const lastStuck = lastCursorStuckOtelAt.get(pose.id) ?? 0
            if (
              stuckMs >= CURSOR_STUCK_MIN_MS &&
              now - lastStuck >= CURSOR_STUCK_MIN_MS
            ) {
              lastCursorStuckOtelAt.set(pose.id, now)
              event('presentation', 'game_presentation_cursor_stuck', {
                [SESSION_ID_ATTR]: sessionId,
                remotePlayerId: pose.id,
                gapPx: Math.round(gapPx * 10) / 10,
                stuckMs: Math.round(stuckMs),
                paintedX: Math.round(pose.x * 10) / 10,
                paintedY: Math.round(pose.y * 10) / 10,
                wireX: Math.round(wire.x * 10) / 10,
                wireY: Math.round(wire.y * 10) / 10,
              })
            }
          }
          if (
            !sample ||
            Math.hypot(sample.x - pose.x, sample.y - pose.y) >= 1.5
          ) {
            cursorStuckSample.set(pose.id, {
              x: pose.x,
              y: pose.y,
              sinceMs: now,
            })
          }
        }

        const lastOtel = lastRemoteCursorOtelAt.get(pose.id) ?? 0
        if (now - lastOtel >= CURSOR_OTEL_MIN_MS) {
          lastRemoteCursorOtelAt.set(pose.id, now)
          event('presentation', 'cursor_remote', {
            [SESSION_ID_ATTR]: sessionId,
            remotePlayerId: pose.id,
            x: Math.round(pose.x * 10) / 10,
            y: Math.round(pose.y * 10) / 10,
            targetX: Math.round(pose.targetX * 10) / 10,
            targetY: Math.round(pose.targetY * 10) / 10,
            wireX: wire ? Math.round(wire.x * 10) / 10 : undefined,
            wireY: wire ? Math.round(wire.y * 10) / 10 : undefined,
          })
        }

        if (remoteSync.profile === 'relay') {
          const lagKey = `cursor:${pose.id}`
          const lastLag = lastRelayObserverLagOtelAt.get(lagKey) ?? 0
          if (now - lastLag >= CURSOR_OTEL_MIN_MS) {
            lastRelayObserverLagOtelAt.set(lagKey, now)
            const meta = relayWireMetaByPlayer.get(pose.id)
            const sessionNow = getServerSessionElapsedMs(now)
            const wirePaintGapPx = wire
              ? Math.round(Math.hypot(wire.x - pose.x, wire.y - pose.y) * 10) /
                10
              : undefined
            const msSinceWireApply = meta
              ? Math.round(now - meta.receivedAtMs)
              : undefined
            const sessionElapsedSinceWireMs =
              meta && sessionNow !== null
                ? Math.round(sessionNow - meta.envelopeSessionElapsedMs)
                : undefined
            event('presentation', 'game_relay_observer_lag', {
              kind: 'cursor',
              [SESSION_ID_ATTR]: sessionId,
              remotePlayerId: pose.id,
              tickId: meta ? Number(meta.tickId) : undefined,
              msSinceWireApply,
              sessionElapsedSinceWireMs,
              wireClientTimeMs: meta?.cursorClientTimeMs,
              wireApplySessionElapsedMs: meta?.envelopeSessionElapsedMs,
              paintSessionElapsedMs: sessionNow ?? undefined,
              wireX: wire ? Math.round(wire.x * 10) / 10 : undefined,
              wireY: wire ? Math.round(wire.y * 10) / 10 : undefined,
              paintedX: Math.round(pose.x * 10) / 10,
              paintedY: Math.round(pose.y * 10) / 10,
              wirePaintGapPx,
              cursorMotionStale: meta?.cursorMotionStale,
              heldMotionStale: meta?.heldMotionStale,
            })
          }
        }
      }

      for (const pose of frame.remotePiecePoses) {
        const key = `${pose.playerId}:${pose.anchorId}`
        const prevSample = lastPaintedPieceSample.get(key)
        emitPiecePoseJumpIfNeeded({
          sessionId,
          syncProfile: remoteSync.profile,
          key,
          pose,
          prev: prevSample,
          minJumpPx: PIECE_POSE_JUMP_MIN_PX,
        })
        const pieceOtelMinMs =
          pose.presentationPhase === 'settling'
            ? PIECE_SETTLE_OTEL_MIN_MS
            : CURSOR_OTEL_MIN_MS
        const lastOtel = lastRemotePieceOtelAt.get(key) ?? 0
        if (now - lastOtel >= pieceOtelMinMs) {
          lastRemotePieceOtelAt.set(key, now)
          lastPaintedPieceSample.set(key, {
            x: pose.x,
            y: pose.y,
            presentationPhase: pose.presentationPhase,
          })
          event('presentation', 'piece_remote', {
            [SESSION_ID_ATTR]: sessionId,
            remotePlayerId: pose.playerId,
            syncProfile: remoteSync.profile,
            pieceid: pose.anchorId,
            presentationPhase: pose.presentationPhase,
            x: Math.round(pose.x * 10) / 10,
            y: Math.round(pose.y * 10) / 10,
            restX: Math.round(pose.restX * 10) / 10,
            restY: Math.round(pose.restY * 10) / 10,
            gapPx: Math.round(pose.gapPx * 10) / 10,
            glueGapPx: Math.round(pose.glueGapPx * 10) / 10,
            cursorX: Math.round(pose.cursorX * 10) / 10,
            cursorY: Math.round(pose.cursorY * 10) / 10,
            offsetX: Math.round(pose.offsetX * 10) / 10,
            offsetY: Math.round(pose.offsetY * 10) / 10,
          })
          if (remoteSync.profile === 'relay') {
            const lagKey = `held:${pose.playerId}:${pose.anchorId}`
            const lastLag = lastRelayObserverLagOtelAt.get(lagKey) ?? 0
            if (now - lastLag >= CURSOR_OTEL_MIN_MS) {
              lastRelayObserverLagOtelAt.set(lagKey, now)
              const meta = relayWireMetaByPlayer.get(pose.playerId)
              const sessionNow = getServerSessionElapsedMs(now)
              const msSinceWireApply = meta
                ? Math.round(now - meta.receivedAtMs)
                : undefined
              const sessionElapsedSinceWireMs =
                meta && sessionNow !== null
                  ? Math.round(sessionNow - meta.envelopeSessionElapsedMs)
                  : undefined
              event('presentation', 'game_relay_observer_lag', {
                kind: 'held_piece',
                [SESSION_ID_ATTR]: sessionId,
                remotePlayerId: pose.playerId,
                pieceid: pose.anchorId,
                presentationPhase: pose.presentationPhase,
                tickId: meta ? Number(meta.tickId) : undefined,
                msSinceWireApply,
                sessionElapsedSinceWireMs,
                wireClientTimeMs: meta?.cursorClientTimeMs,
                wireApplySessionElapsedMs: meta?.envelopeSessionElapsedMs,
                paintSessionElapsedMs: sessionNow ?? undefined,
                paintedX: Math.round(pose.x * 10) / 10,
                paintedY: Math.round(pose.y * 10) / 10,
                restGapPx: Math.round(pose.gapPx * 10) / 10,
                glueGapPx: Math.round(pose.glueGapPx * 10) / 10,
                cursorMotionStale: meta?.cursorMotionStale,
                heldMotionStale: meta?.heldMotionStale,
              })
            }
          }
          if (
            pose.presentationPhase === 'holding' &&
            pose.glueGapPx >= GLUE_BREAK_MIN_PX
          ) {
            const glueKey = pose.playerId
            const lastGlue = lastGlueBreakOtelAt.get(glueKey) ?? 0
            if (now - lastGlue >= GLUE_BREAK_OTEL_MIN_MS) {
              lastGlueBreakOtelAt.set(glueKey, now)
              event('presentation', 'game_presentation_glue_break', {
                [SESSION_ID_ATTR]: sessionId,
                remotePlayerId: pose.playerId,
                pieceid: pose.anchorId,
                glueGapPx: Math.round(pose.glueGapPx * 10) / 10,
                gapPx: Math.round(pose.gapPx * 10) / 10,
              })
            }
          }
        }
      }

      setCursors((prev) =>
        cursorsEqual(prev, frame.cursors) ? prev : frame.cursors,
      )
      setRaisedGroups((prev) =>
        sameStrings(prev, frame.raisedGroups) ? prev : frame.raisedGroups,
      )
      setView((prev) =>
        prev && boardsEqual(prev, frame.placements) ? prev : frame.placements,
      )
    }

    let paintBackup = 0
    const PAINT_BACKUP_FOCUSED_MS = 50
    const PAINT_BACKUP_UNFOCUSED_VISIBLE_MS = 33
    const PAINT_BACKUP_HIDDEN_MS = 250

    const schedulePaintBackup = () => {
      window.clearTimeout(paintBackup)
      if (closed) return
      const delay = tabIsHidden()
        ? PAINT_BACKUP_HIDDEN_MS
        : playWindowInactive()
          ? PAINT_BACKUP_UNFOCUSED_VISIBLE_MS
          : PAINT_BACKUP_FOCUSED_MS
      paintBackup = window.setTimeout(() => {
        if (closed) return
        paint()
        schedulePaintBackup()
      }, delay)
    }

    const tick = () => {
      if (closed) return
      paint()
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    schedulePaintBackup()

    let exportKeepalive = 0
    const OTEL_EXPORT_UNFOCUSED_MS = 2000

    const emitFocusState = (reason: string) => {
      event('bootstrap', 'game_tab_focus', {
        [SESSION_ID_ATTR]: sessionId,
        reason,
        hidden: tabIsHidden(),
        hasFocus: documentHasFocus(),
        visibilityState: tabVisibilityState(),
      })
    }

    const pulseOtelExport = () => {
      window.clearTimeout(exportKeepalive)
      if (closed) return
      if (playWindowInactive()) {
        const now = performance.now()
        event('bootstrap', 'game_otel_export_pulse', {
          [SESSION_ID_ATTR]: sessionId,
          hidden: tabIsHidden(),
          hasFocus: documentHasFocus(),
          msSinceLastTick:
            lastWorldFreshAtMs > 0
              ? Math.round(now - lastWorldFreshAtMs)
              : undefined,
        })
        void flushOtelTraces()
        if (import.meta.env.DEV) {
          void import('../dev/otelDiagLog.ts').then(({ otelDiagLog }) =>
            otelDiagLog('export_pulse', {
              msSinceLastTick:
                lastWorldFreshAtMs > 0
                  ? Math.round(now - lastWorldFreshAtMs)
                  : undefined,
            }),
          )
        }
      }
      exportKeepalive = window.setTimeout(
        pulseOtelExport,
        OTEL_EXPORT_UNFOCUSED_MS,
      )
    }
    pulseOtelExport()

    const unsubTabVisibility = subscribeTabVisibility(() => {
      emitFocusState('visibility')
      if (!playWindowInactive()) {
        maybeRequestResync(performance.now(), 'focus')
        void flushOtelTraces()
      }
      schedulePaintBackup()
    })

    return () => {
      closed = true
      stopRelayKeepalive?.()
      stopPlayUnfocusedKeepalive()
      unsubTabVisibility()
      window.clearTimeout(exportKeepalive)
      window.clearTimeout(paintBackup)
      input.dispose()
      window.cancelAnimationFrame(frame)
      remoteCursorSmoothRef.current.clear()
      remotePresentationRef.current.clear()
      session.close()
      sessionRef.current = null
      setTransport(null)
      api.current = {
        reportPointer: () => {},
        reportPointerGone: () => {},
        reportDrag: () => {},
        reportDragEnd: () => {},
        reportDragCancel: () => {},
      }
    }
  }, [
    sessionId,
    player.id,
    play,
    board,
    built,
    joinGeneration,
    setTransport,
    wireTraceBuffer,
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
  const reportDragEnd = useCallback((placements: Placement[]) => {
    api.current.reportDragEnd(placements)
  }, [])
  const reportDragCancel = useCallback(() => {
    api.current.reportDragCancel()
  }, [])
  return {
    placements: view,
    cursors,
    raisedGroups,
    masterId: null,
    yieldNonce,
    transport,
    rttMs,
    reportPointer,
    reportPointerGone,
    reportDrag,
    reportDragEnd,
    reportDragCancel,
    wireTracks,
  }
}
