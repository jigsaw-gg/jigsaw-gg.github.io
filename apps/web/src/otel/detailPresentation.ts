import { SESSION_ELAPSED_MS_ATTR } from './attrs.ts'
import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { flag, num, pairXY, player, session, str } from './detailFormat.ts'

export function fillPresentationDetails(
  operationName: string,
  attrs: DetailAttrs,
  put: DetailPut,
): boolean {
  const a = attrs
  switch (operationName) {
    case 'game_wire_hold_offset_drift':
      put(1, `hold offset drift ${num(a, 'driftPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} tick=${num(a, 'tickId') ?? '?'}`,
      )
      put(3, pairXY(a, 'wireCursorX', 'wireCursorY'))
      return true
    case 'game_wire_cursor_jump_rejected':
    case 'game_wire_cursor_tracking_resync':
      put(
        1,
        `${operationName.includes('resync') ? 'cursor tracking resync' : 'cursor jump rejected'} ${num(a, 'jumpPx') ?? '?'}px (${str(a, 'presentationPhase') ?? '?'})`,
      )
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} tick=${num(a, 'tickId') ?? '?'}`,
      )
      put(3, pairXY(a, 'wireX', 'wireY'))
      return true
    case 'game_relay_observer_lag':
      put(1, `${str(a, 'kind') ?? 'observer'}: lag wire→paint`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'}${str(a, 'pieceid') ? ` piece=${str(a, 'pieceid')}` : ''}`,
      )
      put(
        3,
        `msSinceWire=${str(a, 'msSinceWireApply') ?? '?'} gapPx=${str(a, 'wirePaintGapPx') ?? str(a, 'restGapPx') ?? '?'}`,
      )
      return true
    case 'game_presentation_parking':
      put(1, 'parking remote cursor')
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} staleMs=${num(a, 'staleMs') ?? '?'}`,
      )
      put(3, pairXY(a, 'parkX', 'parkY'))
      return true
    case 'game_presentation_phase':
      put(1, `phase ${str(a, 'phase') ?? '?'} gap=${num(a, 'gapPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} profile=${str(a, 'syncProfile') ?? '?'}`,
      )
      put(3, str(a, 'pieceid') ? `piece=${str(a, 'pieceid')}` : undefined)
      return true
    case 'game_presentation_cursor_stuck':
      put(
        1,
        `cursor stuck ${num(a, 'stuckMs') ?? '?'}ms gap=${num(a, 'gapPx') ?? '?'}px`,
      )
      put(2, `remote=${str(a, 'remotePlayerId') ?? '?'}`)
      put(3, pairXY(a, 'paintedX', 'paintedY'))
      return true
    case 'game_relay_pose_pair_diag':
      put(
        1,
        `${flag(a, 'offsetLocked') ? 'locked' : 'open'} glue wireΔ ${num(a, 'wireOffsetDriftPx') ?? '?'}px appliedΔ ${num(a, 'appliedChangedPx') ?? '?'}px`,
      )
      put(
        2,
        `${str(a, 'pairMode') ?? '?'} skew ${num(a, 'pairSkewMs') ?? num(a, 'clientTimeSkewMs') ?? '?'}ms cursor Δ${num(a, 'cursorMovedPx') ?? '?'} held Δ${num(a, 'heldMovedPx') ?? '?'}`,
      )
      put(3, pairXY(a, 'appliedOffsetX', 'appliedOffsetY'))
      return true
    case 'game_presentation_glue_break':
      put(1, `glue break ${num(a, 'glueGapPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} piece=${str(a, 'pieceid') ?? '?'}`,
      )
      put(3, `gapPx=${num(a, 'gapPx') ?? '?'}`)
      return true
    case 'game_presentation_release_tick':
      put(1, 'release tick edge')
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} piece=${str(a, 'pieceid') ?? '?'}`,
      )
      put(
        3,
        `phase=${str(a, 'presentationPhase') ?? '?'} members=${num(a, 'memberCount') ?? '?'}`,
      )
      return true
    case 'game_presentation_piece_pose_jump':
      put(1, `piece jump ${num(a, 'jumpPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} piece=${str(a, 'pieceid') ?? '?'}`,
      )
      put(
        3,
        `${str(a, 'presentationPhase') ?? '?'} ← ${str(a, 'prevPresentationPhase') ?? '?'}`,
      )
      return true
    case 'cursor_remote':
      put(1, pairXY(a, 'x', 'y'))
      put(
        2,
        pairXY(a, 'targetX', 'targetY')
          ? `target ${pairXY(a, 'targetX', 'targetY')}`
          : undefined,
      )
      put(
        3,
        pairXY(a, 'wireX', 'wireY')
          ? `wire ${pairXY(a, 'wireX', 'wireY')}`
          : undefined,
      )
      return true
    case 'piece_remote':
      put(
        1,
        `${str(a, 'presentationPhase') ?? '?'} piece=${str(a, 'pieceid') ?? '?'} gap=${num(a, 'gapPx') ?? '?'}px`,
      )
      put(2, pairXY(a, 'x', 'y') ?? undefined)
      put(
        3,
        pairXY(a, 'restX', 'restY')
          ? `rest ${pairXY(a, 'restX', 'restY')}`
          : undefined,
      )
      return true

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
        `tick=${str(a, 'lastWorldTickId') ?? '?'} boardRev=${str(a, 'lastBoardRev') ?? '?'}`,
      )
      put(3, str(a, 'pendingMinBoardRev'))
      return true
    default:
      return false
  }
}
