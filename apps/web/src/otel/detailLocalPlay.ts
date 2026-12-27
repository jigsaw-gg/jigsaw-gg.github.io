import { SESSION_ELAPSED_MS_ATTR } from './attrs.ts'
import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { flag, num, pairXY, player, session, str } from './detailFormat.ts'

/** Local input, gamepad, and claim/release rows. Observer paint stays in detailPresentation. */
export function fillLocalPlayDetails(
  operationName: string,
  attrs: DetailAttrs,
  put: DetailPut,
): boolean {
  const a = attrs
  switch (operationName) {
    case 'cursor_local':
      put(1, flag(a, 'hide') ? 'hide' : (pairXY(a, 'x', 'y') ?? 'cursor'))
      put(2, player(a) ? `player=${player(a)}` : undefined)
      return true
    case 'piece_drag_start':
      put(1, `drag start piece=${str(a, 'pieceId') ?? '?'}`)
      put(
        2,
        `group=${str(a, 'group') ?? '?'} ${str(a, 'pointerType') ?? ''}`.trim(),
      )
      put(3, `cruise=${flag(a, 'cruise')}`)
      return true
    case 'piece_drag_end':
      put(
        1,
        `drag end piece=${str(a, 'pieceId') ?? '?'} commit=${flag(a, 'commit')}`,
      )
      put(2, `group=${str(a, 'group') ?? '?'}`)
      return true
    case 'game_relay_cursor_uplink':
      put(1, pairXY(a, 'x', 'y'))
      put(2, player(a) ? `player=${player(a)}` : undefined)
      put(3, str(a, SESSION_ELAPSED_MS_ATTR))
      return true
    case 'game_relay_held_uplink':
      put(
        1,
        pairXY(a, 'heldX', 'heldY')
          ? `held ${pairXY(a, 'heldX', 'heldY')}`
          : 'held uplink',
      )
      put(2, `anchor=${num(a, 'anchorPieceIndex') ?? '?'}`)
      put(3, str(a, SESSION_ELAPSED_MS_ATTR))
      return true
    case 'gamepad_install':
      put(1, 'gamepad poller install')
      return true
    case 'gamepad_connected':
      put(1, 'gamepad connected')
      return true
    case 'gamepad_ui_install':
      put(1, 'gamepad UI nav install')
      return true
    case 'gamepad_ui_move_focus':
      put(1, `focus ${str(a, 'direction') ?? '?'}`)
      return true
    case 'gamepad_ui_activate':
      put(1, `activate ${str(a, 'tag') ?? 'element'}`)
      put(2, str(a, 'className'))
      return true
    case 'game_claim_denied_local':
      put(1, 'local claim denied')
      put(2, `claimId=${num(a, 'clientClaimId') ?? '?'}`)
      put(3, `denied=${num(a, 'denied') ?? '?'}`)
      return true
    case 'game_merge_denied_local':
      put(1, 'local merge denied')
      put(2, `mergeId=${num(a, 'clientMergeId') ?? '?'}`)
      put(3, str(a, 'rejectReason'))
      return true
    case 'game_force_release':
      put(1, 'force release (server)')
      put(2, session(a) ? `session=${session(a)}` : undefined)
      return true
    case 'game_release_send':
      put(1, `release send members=${num(a, 'memberCount') ?? '?'}`)
      put(
        2,
        `tick=${str(a, 'lastWorldTickId') ?? '?'} boardRev=${str(a, 'lastBoardRev') ?? '?'} rot=${str(a, 'rotation') ?? '?'}`,
      )
      put(
        3,
        `gap=${str(a, 'maxGapPx') ?? '?'} hole=${flag(a, 'hole')} mixed=${flag(a, 'mixedRotation')}`,
      )
      return true
    case 'game_release_tick':
      put(1, `release tick pending=${num(a, 'pendingPieces') ?? '?'}`)
      put(
        2,
        `kept=${num(a, 'skippedRelayLocal') ?? '0'} stale=${num(a, 'skippedStaleRev') ?? '0'}`,
      )
      put(3, `boardRev=${str(a, 'boardRev') ?? '?'}`)
      return true
    default:
      return false
  }
}
