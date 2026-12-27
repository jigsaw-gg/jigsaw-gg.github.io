import {
  event,
  getServerSessionElapsedMs,
  PLAYER_ID_ATTR,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
} from '../../otel/index.ts'
import { dequantize } from '../../world/motion/index.ts'
import { pieceIndex } from '../../world/groups/index.ts'
import { createLocalInputApi } from '../../world/localInput/index.ts'
import { placementsToFinalPoses } from '../applyTick.ts'
import { packetToSample } from '../motionCodec.ts'
import { noteDiagLocalRelease } from '../releasePoseDiag.ts'
import { noteRelayLocalRelease } from '../relayBoardGuard.ts'
import { releaseMemberGap } from './boardGap.ts'
import { CURSOR_OTEL_MIN_MS } from './constants.ts'
import { offerMerge } from './mergeGate.ts'
import type { WorldRun } from './runtime.ts'

export function bindLocalInput(run: WorldRun) {
  return createLocalInputApi(
    run.sessionId,
    {
      sendCursor: (packet) => {
        const sample = packetToSample(packet)
        run.session.sendCursor(sample)
        if (run.remoteSync.profile !== 'relay' || packet.hide) return
        const now = performance.now()
        if (now - run.lastRelayUplinkOtelAt.value < CURSOR_OTEL_MIN_MS) return
        run.lastRelayUplinkOtelAt.value = now
        const sessionElapsed = getServerSessionElapsedMs(now)
        event('input', 'game_relay_cursor_uplink', {
          [SESSION_ID_ATTR]: run.sessionId,
          [PLAYER_ID_ATTR]: run.playerRef.current.id,
          x: Math.round(dequantize(sample.xQ) * 10) / 10,
          y: Math.round(dequantize(sample.yQ) * 10) / 10,
          clientTimeMs: sample.clientTimeMs,
          ...(sessionElapsed !== null
            ? { [SESSION_ELAPSED_MS_ATTR]: sessionElapsed }
            : {}),
        })
      },
      sendClaim: (indices, anchor, claimId) =>
        run.session.sendClaim(indices, anchor, claimId),
      sendMerge: (input) => {
        offerMerge(run.mergeGate, input, (request) => {
          if (run.closed) return
          run.session.sendMerge(request)
        })
      },
      sendMoveHeld: (input) => {
        const motion = packetToSample(input.packet)
        run.session.sendMoveHeld({
          anchorPieceIndex: input.anchorPieceIndex,
          groupId: input.groupId,
          members: input.members,
          motion,
        })
        if (run.remoteSync.profile !== 'relay' || input.packet.hide) return
        const now = performance.now()
        if (now - run.lastRelayUplinkOtelAt.value < CURSOR_OTEL_MIN_MS) return
        run.lastRelayUplinkOtelAt.value = now
        const sessionElapsed = getServerSessionElapsedMs(now)
        event('input', 'game_relay_held_uplink', {
          [SESSION_ID_ATTR]: run.sessionId,
          [PLAYER_ID_ATTR]: run.playerRef.current.id,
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
        const geo = run.builtRef.current
        if (!geo) return
        const pieceIndices = memberIds
          .map((id) => pieceIndex(id, geo.cols, geo.rows))
          .filter((v): v is number => v !== null)
        let pendingMinBoardRev: number | undefined
        if (pieceIndices.length > 0) {
          pendingMinBoardRev = Number(
            noteRelayLocalRelease(
              run.relayBoardGuard,
              pieceIndices,
              run.lastAppliedBoardRev,
            ),
          )
          // Optimistic piece rev. A tick built before the server release still
          // carries the old rev, including when some other bump advanced the
          // board rev first. The release tick's rev catches this value.
          for (const idx of pieceIndices) {
            const prev = run.pieceRevByIndex.get(idx) ?? 0
            run.pieceRevByIndex.set(idx, prev + 1)
          }
        }
        const gap = releaseMemberGap(
          placements,
          memberIds,
          geo.cellW,
          geo.cellH,
        )
        const snapPx = Math.max(geo.cellW, geo.cellH) * 0.05
        const rotations = new Set(
          memberIds
            .map((id) => placements.find((piece) => piece.id === id)?.rotation)
            .filter((rotation): rotation is number => rotation !== undefined),
        )
        event('piece-logic', 'game_release_send', {
          [SESSION_ID_ATTR]: run.sessionId,
          memberCount: memberIds.length,
          lastWorldTickId:
            run.lastAppliedWorldTickId >= 0n
              ? Number(run.lastAppliedWorldTickId)
              : undefined,
          lastBoardRev:
            run.lastAppliedBoardRev >= 0n
              ? Number(run.lastAppliedBoardRev)
              : undefined,
          pendingMinBoardRev,
          maxGapPx: Math.round(gap.maxGapPx * 10) / 10,
          snapPx: Math.round(snapPx * 10) / 10,
          hole: gap.maxGapPx > snapPx,
          rotation: gap.rotation,
          mixedRotation: rotations.size > 1,
        })
        noteDiagLocalRelease({
          placements,
          memberIds,
          boardRev:
            run.lastAppliedBoardRev >= 0n
              ? Number(run.lastAppliedBoardRev)
              : undefined,
          profile: run.remoteSync.profile,
        })
        run.session.sendRelease(
          placementsToFinalPoses(placements, geo.cols, geo.rows, memberIds),
        )
      },
      sendReleaseEmpty: () => run.session.sendRelease([]),
      sendRotate: (input) => run.session.sendRotate(input),
    },
    {
      built: () => run.builtRef.current,
      resting: () => run.restingRef.current,
      localDrag: {
        get: () => run.localDragRef.current,
        set: (value) => {
          run.localDragRef.current = value
        },
      },
      playerId: () => run.playerRef.current.id,
      applyBoard: run.applyBoard,
      noteUnconfirmedHold: (claimId, before) => {
        run.unconfirmedHolds.set(claimId, {
          before,
          releasedAt: performance.now(),
        })
      },
    },
    { claim: run.claimCounter, merge: run.mergeCounter },
    run.remoteSync.profile === 'relay'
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
}
