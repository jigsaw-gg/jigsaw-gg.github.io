import type { PlayerPose } from '../../network/gen/game_pb.ts'
import { sampleToPacket } from '../motionCodec.ts'

export function tickPlayers(players: readonly PlayerPose[]) {
  return players.map((pose) => ({
    playerId: pose.playerId,
    cursor: pose.cursor ? sampleToPacket(pose.cursor) : null,
    held: pose.held ? sampleToPacket(pose.held) : null,
    cursorClientTimeMs: pose.cursor ? pose.cursor.clientTimeMs : undefined,
    heldClientTimeMs: pose.held ? pose.held.clientTimeMs : undefined,
    heldMemberIndices: pose.heldMemberIndices,
    heldAnchorPieceIndex: pose.heldAnchorPieceIndex,
    heldGroupId: pose.heldGroupId,
    cursorMotionStale: pose.cursorMotionStale,
    heldMotionStale: pose.heldMotionStale,
  }))
}
