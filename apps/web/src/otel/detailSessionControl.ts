import { SESSION_ELAPSED_MS_ATTR } from './attrs.ts'
import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { flag, num, player, session, str } from './detailFormat.ts'

export function fillSessionControlDetails(
  operationName: string,
  attrs: DetailAttrs,
  put: DetailPut,
): boolean {
  const a = attrs
  switch (operationName) {
    case 'game_session_clock_regressed':
      put(1, `clock regressed ${num(a, 'regressionMs') ?? '?'}ms`)
      put(2, `${num(a, 'previousMs') ?? '?'}→${num(a, 'offeredMs') ?? '?'} ms`)
      put(3, `serverSeq=${str(a, 'serverSeq') ?? '?'}`)
      return true
    case 'game_session_clock_catch_up':
      put(1, `clock catch-up ${num(a, 'jumpMs') ?? '?'}ms`)
      put(2, `${num(a, 'previousMs') ?? '?'}→${num(a, 'offeredMs') ?? '?'} ms`)
      put(3, `serverSeq=${str(a, 'serverSeq') ?? '?'}`)
      return true
    case 'game_claim_send':
      put(1, `claim send pieces=${num(a, 'pieceCount') ?? '?'}`)
      put(
        2,
        `anchor=${num(a, 'anchorPieceIndex') ?? '?'} id=${num(a, 'clientClaimId') ?? '?'}`,
      )
      return true
    case 'game_claim_result':
      put(1, `claim ${flag(a, 'accepted') ? 'ok' : 'denied'}`)
      put(
        2,
        `granted=${num(a, 'granted') ?? '?'} denied=${num(a, 'denied') ?? '?'}`,
      )
      put(
        3,
        str(a, 'holderPlayerId')
          ? `holder=${str(a, 'holderPlayerId')}`
          : undefined,
      )
      return true
    case 'game_merge_send':
      put(
        1,
        `merge ${num(a, 'movingGroupId') ?? '?'}→${num(a, 'targetGroupId') ?? '?'}`,
      )
      put(
        2,
        `movingMembers=${num(a, 'movingMembers') ?? '?'} targetMembers=${num(a, 'targetMembers') ?? '?'}`,
      )
      put(3, `clientMergeId=${num(a, 'clientMergeId') ?? '?'}`)
      return true
    case 'game_merge_result':
      put(1, `merge ${flag(a, 'accepted') ? 'ok' : 'denied'}`)
      put(2, `resultingGroupId=${num(a, 'resultingGroupId') ?? '?'}`)
      put(3, str(a, 'rejectReason'))
      return true
    case 'game_board_gap':
      put(
        1,
        `board gap ${num(a, 'maxGapPx') ?? '?'}px ${flag(a, 'hole') ? 'hole' : 'ok'}`,
      )
      put(2, `${str(a, 'source') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `${str(a, 'pieceId') ?? '?'}~${str(a, 'neighborId') ?? '?'} group=${str(a, 'group') ?? '?'}`,
      )
      return true
    case 'game_resync_send':
      put(1, 'resync')
      put(
        2,
        `lastTickId=${num(a, 'lastTickId') ?? '?'} lastBoardRev=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      return true
    case 'game_presence':
      put(1, 'presence')
      put(
        2,
        `players=${num(a, 'playerCount') ?? '?'} removed=${num(a, 'removed') ?? '?'}`,
      )
      return true
    case 'game_event':
      put(1, `game event kind=${str(a, 'kind') ?? '?'}`)
      put(2, `hasBoard=${flag(a, 'hasBoard')}`)
      return true
    case 'game_heartbeat_slow':
      put(1, `heartbeat slow rtt=${num(a, 'rttMs') ?? '?'}ms`)
      return true
    case 'game_relay_tick_envelope':
      put(1, 'tick envelope (hidden tab)')
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(3, str(a, SESSION_ELAPSED_MS_ATTR))
      return true
    case 'game_world_ready':
      put(1, `world ready ${str(a, 'transport') ?? '?'}`)
      put(2, `session=${session(a) ?? '?'} player=${player(a) ?? '?'}`)
      put(3, `boardPieces=${num(a, 'boardPieces') ?? '?'}`)
      return true
    case 'game_world_connect_failed':
      put(1, `world connect failed: ${str(a, 'message') ?? '?'}`)
      put(2, `session=${session(a) ?? '?'}`)
      return true
    case 'game_play_websocket_fallback':
      put(1, `websocket fallback stall=${num(a, 'stallMs') ?? '?'}ms`)
      put(2, `transport=${str(a, 'transport') ?? '?'}`)
      return true
    case 'game_world_stream_stale':
      put(
        1,
        `world stale ${num(a, 'staleMs') ?? '?'}ms (${str(a, 'reason') ?? '?'})`,
      )
      put(2, `tabHidden=${flag(a, 'tabHidden')}`)
      return true
    case 'game_sync_profile_mismatch':
      put(1, 'sync profile mismatch')
      put(2, `local=${str(a, 'localProfile') ?? '?'}`)
      put(3, `server=${str(a, 'serverProfile') ?? '?'}`)
      return true
    default:
      return false
  }
}
