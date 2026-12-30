import {
  event,
  PLAYER_ID_ATTR,
  SESSION_ID_ATTR,
  setTelemetrySink,
} from '../../otel/index.ts'
import { startPlayUnfocusedKeepalive } from '../../core/playUnfocusedKeepalive.ts'
import { GameSyncSession } from '../../network/syncSession.ts'
import {
  boardJsonToPlacements,
  syncPieceRevsFromSnapshot,
} from '../applyTick.ts'
import { noteEdgeLock } from './edgeLock.ts'
import {
  absorbAuthoritativeBoard,
  applyBoard,
  relayBoardApply,
  skipHeldIds,
} from './board.ts'
import { bindLocalInput } from './uplink.ts'
import { startWorldPaint } from './paintLoop.ts'
import {
  onMissingUpdates,
  onPoseFanout,
  startPosePacketRepair,
} from './packetRepair.ts'
import { onPoseSnapshot } from './pose.ts'
import { requestResync, worldStreamStale } from './resync.ts'
import { createWorldRun, type WorldRun, type WorldRunDeps } from './runtime.ts'
import {
  onClaimResult,
  onGameEvent,
  onMergeResult,
  onPresence,
  onReleaseHoldVote,
  onFixEdgeVote,
  onUntangleVote,
  onWelcome,
} from './sessionEvents.ts'
import { handleWorldTick } from './tick.ts'

function bindRunMethods(run: WorldRun): void {
  run.worldStreamStaleMs = (now) => worldStreamStale(run, now)
  run.maybeRequestResync = (now, reason) => requestResync(run, now, reason)
  run.relayBoardApply = () => relayBoardApply(run)
  run.absorbAuthoritativeBoard = (snapshot, cols, template, source) =>
    absorbAuthoritativeBoard(run, snapshot, cols, template, source)
  run.skipHeldIds = () => skipHeldIds(run)
  run.applyBoard = (placements) => applyBoard(run, placements)
}

export function runWorldSession(deps: WorldRunDeps): () => void {
  deps.remoteCursorSmoothRef.current.clear()
  deps.remotePresentationRef.current.clear()
  deps.authoritativeWireRef.current.clear()
  deps.remoteMotionStaleRef.current.clear()

  const run = createWorldRun(deps)
  run.packetRepair = startPosePacketRepair(run)
  bindRunMethods(run)

  const initial =
    deps.board && deps.board.pieces.length > 0
      ? boardJsonToPlacements(deps.board, deps.built.cols, deps.built.template)
      : deps.built.template.map((piece) => ({ ...piece }))
  run.restingRef.current = initial
  if (deps.board?.pieces.length) {
    syncPieceRevsFromSnapshot(run.pieceRevByIndex, deps.board.pieces)
    const br = Number(deps.board.boardRev)
    if (Number.isFinite(br) && br >= 0) {
      run.lastAppliedBoardRev = BigInt(br)
    }
    if (deps.board.edgeFixed !== undefined) {
      noteEdgeLock(run, deps.board.edgeFixed, deps.board.edgeGroupId ?? 0)
    }
  }
  queueMicrotask(() => {
    if (run.closed) return
    run.setView(initial)
  })

  const session = new GameSyncSession(
    run.sessionId,
    deps.playerId,
    {
      onWelcome: (welcome, seq, serverTimeMs) =>
        onWelcome(run, welcome, seq, serverTimeMs),
      onTick: (tick, wire) => handleWorldTick(run, tick, wire),
      onPoseSnapshot: (snap) => onPoseSnapshot(run, snap),
      onPoseFanout: (fanout, wire) => onPoseFanout(run, fanout, wire),
      onMissingUpdates: (reply) => onMissingUpdates(run, reply),
      onClaimResult: (result) => onClaimResult(run, result),
      onMergeResult: (result) => onMergeResult(run, result),
      onPresence: (presence) => onPresence(run, presence),
      onGameEvent: (gameEvent) => onGameEvent(run, gameEvent),
      onUntangleVote: (vote, seq) => onUntangleVote(run, vote, seq),
      onReleaseHoldVote: (vote, seq) => onReleaseHoldVote(run, vote, seq),
      onFixEdgeVote: (vote, seq) => onFixEdgeVote(run, vote, seq),
      onHeartbeatAck: (rtt) => run.setRttMs(rtt),
      onClose: () => {
        if (run.closed) return
        run.setTransport(null)
      },
    },
    { coalesceHiddenTicks: run.remoteSync.profile === 'relay' },
  )
  run.session = session
  run.sessionRef.current = session
  setTelemetrySink((bytes) => session.sendTelemetry(bytes))
  const stopRelayKeepalive =
    run.remoteSync.profile === 'relay'
      ? startPlayUnfocusedKeepalive()
      : undefined

  void session
    .connect(deps.play)
    .then(() => {
      if (run.closed) {
        session.close()
        return
      }
      const kind = session.transportKind
      run.setTransport(kind)
      event('networking', 'game_world_ready', {
        [SESSION_ID_ATTR]: run.sessionId,
        [PLAYER_ID_ATTR]: deps.playerId,
        transport: kind ?? 'none',
        boardPieces: deps.board?.pieces.length ?? 0,
      })
    })
    .catch((err: unknown) => {
      if (run.closed) return
      const message = err instanceof Error ? err.message : String(err)
      event('networking', 'game_world_connect_failed', {
        [SESSION_ID_ATTR]: run.sessionId,
        [PLAYER_ID_ATTR]: deps.playerId,
        message,
      })
      run.setTransport(null)
    })

  const input = bindLocalInput(run)
  run.resetDragSender = input.resetDragSender
  run.api.current = input.api
  return startWorldPaint(run, input, stopRelayKeepalive)
}
