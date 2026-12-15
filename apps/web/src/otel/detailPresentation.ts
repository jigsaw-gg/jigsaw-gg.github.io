import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { flag, num, pairXY, str } from './detailFormat.ts'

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
      put(
        1,
        `${str(a, 'syncProfile') ?? 'relay'} ${str(a, 'kind') ?? 'observer'}: lag wire→paint`,
      )
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'}${str(a, 'pieceid') ? ` piece=${str(a, 'pieceid')}` : ''}`,
      )
      put(
        3,
        `msSinceWire=${str(a, 'msSinceWireApply') ?? '?'} gapPx=${str(a, 'wirePaintGapPx') ?? str(a, 'restGapPx') ?? '?'} cursorT=${str(a, 'wireClientTimeMs') ?? '?'} heldT=${str(a, 'heldClientTimeMs') ?? '?'}`,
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
        `${str(a, 'syncProfile') ?? 'relay'} ${str(a, 'pairMode') ?? '?'} skew ${num(a, 'pairSkewMs') ?? num(a, 'clientTimeSkewMs') ?? '?'}ms cursor Δ${num(a, 'cursorMovedPx') ?? '?'} held Δ${num(a, 'heldMovedPx') ?? '?'}`,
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
    default:
      return false
  }
}
