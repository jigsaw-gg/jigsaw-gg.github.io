import { SESSION_ELAPSED_MS_ATTR } from './attrs.ts'
import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { flag, num, pairXY, str } from './detailFormat.ts'

export function fillSessionWireDetails(
  operationName: string,
  attrs: DetailAttrs,
  put: DetailPut,
): boolean {
  const a = attrs
  switch (operationName) {
    case 'game_tick_stale':
      put(1, `tick stale (${str(a, 'reason') ?? 'regressed'})`)
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `lastTick=${num(a, 'lastTickId') ?? '?'} lastBoardRev=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      return true
    case 'game_tick_drop_not_ready':
      put(1, 'tick dropped (board not ready)')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(
        3,
        `geo=${flag(a, 'hasGeo')} board=${flag(a, 'hasBoard')} hidden=${flag(a, 'tabHidden')}`,
      )
      return true
    case 'game_tick_board_regressed':
      put(1, 'board rev regressed')
      put(
        2,
        `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'} last=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      put(
        3,
        `deltas=${num(a, 'pieceDeltaCount') ?? '?'} holdings=${num(a, 'holdingCount') ?? '?'}`,
      )
      return true
    case 'game_tick_piece_rev_stale':
      put(1, 'skipped stale piece rev')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `skipped=${num(a, 'skippedPieces') ?? '?'}`)
      return true
    case 'game_tick_relay_local_kept':
      put(1, 'kept relay-local pieces')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `kept=${num(a, 'keptPieces') ?? '?'}`)
      return true
    case 'game_wire_cursor_tick_rejected':
      put(1, `cursor tick rejected jump=${num(a, 'jumpPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} tick=${num(a, 'tickId') ?? '?'}`,
      )
      put(3, pairXY(a, 'wireX', 'wireY'))
      return true
    case 'game_pose_snapshot':
      put(1, 'pose snapshot applied')
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `players=${num(a, 'playerCount') ?? '?'} pieces=${num(a, 'pieceCount') ?? '?'}`,
      )
      return true
    case 'game_pose_snapshot_stale':
      put(1, `pose snapshot stale (${str(a, 'reason') ?? '?'})`)
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `lastTick=${num(a, 'lastTickId') ?? '?'} lastBoardRev=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      return true
    case 'game_pose_snapshot_piece_rev_stale':
      put(1, 'snapshot skipped stale rev')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `skipped=${num(a, 'skippedPieces') ?? '?'}`)
      return true
    case 'game_pose_snapshot_relay_local_kept':
      put(1, 'snapshot kept relay-local')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `kept=${num(a, 'keptPieces') ?? '?'}`)
      return true
    case 'game_relay_tick_ingress':
      put(1, `${str(a, 'syncProfile') ?? 'relay'} tick ingress`)
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `interArrivalMs=${str(a, 'interArrivalMs') ?? '?'} sessMs=${str(a, SESSION_ELAPSED_MS_ATTR) ?? '?'}`,
      )
      return true
    case 'game_missing_updates':
      put(1, 'pose hole repair')
      put(
        2,
        `head=${num(a, 'headPacketId') ?? '?'} players=${num(a, 'playerCount') ?? '?'}`,
      )
      put(3, `holes=${num(a, 'holeCount') ?? '?'}`)
      return true
    case 'game_missing_updates_failed':
      put(1, 'pose hole repair failed')
      put(2, str(a, 'message'))
      return true
    case 'game_relay_wire_cursor':
      put(1, pairXY(a, 'wireX', 'wireY'))
      put(
        2,
        `${str(a, 'syncProfile') ?? 'relay'} remote=${str(a, 'remotePlayerId') ?? '?'} Δ${str(a, 'interArrivalMs') ?? '?'}ms`,
      )
      put(
        3,
        `cursorT=${str(a, 'cursorClientTimeMs') ?? '?'} heldT=${str(a, 'heldClientTimeMs') ?? '?'}`,
      )
      return true
    case 'relay_connect':
      put(1, `relay probe → ${str(a, 'transport') ?? '?'}`)
      put(2, `wtEnabled=${flag(a, 'wtEnabled')}`)
      return true
    case 'relay_start':
      put(1, 'relay start')
      return true
    case 'relay_stop':
      put(1, 'relay stop')
      return true
    default:
      return false
  }
}
