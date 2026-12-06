import {
  PLAYER_ID_ATTR,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
  TAB_ID_ATTR,
  WEB_COMMIT_SHA_ATTR,
} from './attrs.ts'
import { normalizeOtelAttrKey } from './keys.ts'

type OtelAttributes = Record<string, string | number | boolean | undefined>

export type DetailAttrs = Record<string, string | number | boolean | undefined>

function attrValue(
  attrs: DetailAttrs,
  key: string,
): string | number | boolean | undefined {
  const normalized = normalizeOtelAttrKey(key)
  return attrs[normalized] ?? attrs[key]
}

function str(attrs: DetailAttrs, key: string): string | undefined {
  const v = attrValue(attrs, key)
  if (v === undefined) return undefined
  const text = String(v)
  return text === '' ? undefined : text
}

function num(attrs: DetailAttrs, key: string): number | undefined {
  const v = attrValue(attrs, key)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function flag(attrs: DetailAttrs, key: string): boolean | undefined {
  const v = attrValue(attrs, key)
  return typeof v === 'boolean' ? v : undefined
}

function pairXY(
  attrs: DetailAttrs,
  xKey: string,
  yKey: string,
): string | undefined {
  const x = num(attrs, xKey)
  const y = num(attrs, yKey)
  if (x === undefined || y === undefined) return undefined
  return `(${x}, ${y})`
}

function session(attrs: DetailAttrs): string | undefined {
  return str(attrs, SESSION_ID_ATTR)
}

function player(attrs: DetailAttrs): string | undefined {
  return str(attrs, PLAYER_ID_ATTR)
}

function tab(attrs: DetailAttrs): string | undefined {
  return str(attrs, TAB_ID_ATTR)
}

/** Human-readable OpenObserve table columns — see `dev/otel-attrs.md`. */
export function spanDetails(
  operationName: string,
  attrs: OtelAttributes | DetailAttrs,
): Record<string, string> {
  const out: Record<string, string> = {}
  const put = (slot: 1 | 2 | 3, value: string | undefined) => {
    if (value === undefined || value === '') return
    out[`details_${slot}`] = value
  }

  const a = attrs as DetailAttrs

  switch (operationName) {
    case 'app_document_ready':
      put(1, 'document ready')
      put(2, tab(a) ? `tab=${tab(a)}` : undefined)
      break
    case 'app_bootstrap':
      put(1, 'app bootstrap')
      put(2, tab(a) ? `tab=${tab(a)}` : undefined)
      break
    case 'otel_startup':
      put(1, 'otel sdk startup')
      put(2, tab(a) ? `tab=${tab(a)}` : undefined)
      put(3, str(a, WEB_COMMIT_SHA_ATTR))
      break
    case 'puzzle_create':
      put(1, session(a) ? `create session ${session(a)}` : 'create session')
      put(
        2,
        `pieces=${num(a, 'pieceCount') ?? '?'} seed=${num(a, 'seed') ?? '?'}`,
      )
      break
    case 'puzzle_create_failed':
      put(1, `create failed: ${str(a, 'message') ?? 'unknown'}`)
      put(2, `status=${str(a, 'status') ?? '?'} code=${str(a, 'code') ?? '?'}`)
      break
    case 'puzzle_build':
      put(1, 'build puzzle')
      put(
        2,
        `pieces=${num(a, 'pieceCount') ?? '?'} seed=${num(a, 'seed') ?? '?'}`,
      )
      put(
        3,
        num(a, 'imageWidth') !== undefined &&
          num(a, 'imageHeight') !== undefined
          ? `${num(a, 'imageWidth')}×${num(a, 'imageHeight')}`
          : undefined,
      )
      break
    case 'puzzle_scatter':
      put(1, 'scatter board')
      put(
        2,
        `${num(a, 'cols') ?? '?'}×${num(a, 'rows') ?? '?'} pieces=${num(a, 'pieces') ?? '?'}`,
      )
      put(
        3,
        num(a, 'seed') !== undefined ? `seed=${num(a, 'seed')}` : undefined,
      )
      break
    case 'puzzle_group_merge':
      put(1, `local group merge → ${str(a, 'group') ?? '?'}`)
      put(2, `from neighbor ${str(a, 'neighborGroup') ?? '?'}`)
      break
    case 'puzzle_snap':
      put(1, `snap piece ${str(a, 'pieceid') ?? str(a, 'pieceId') ?? '?'}`)
      put(2, pairXY(a, 'x', 'y'))
      break
    case 'game_tab_focus':
      put(1, `tab focus: ${str(a, 'reason') ?? '?'}`)
      put(2, `hidden=${flag(a, 'hidden')} focus=${flag(a, 'hasFocus')}`)
      put(3, str(a, 'visibilityState'))
      break
    case 'game_otel_export_pulse':
      put(1, 'unfocused export pulse')
      put(2, `msSinceLastTick=${str(a, 'msSinceLastTick') ?? '?'}`)
      put(3, `hidden=${flag(a, 'hidden')} focus=${flag(a, 'hasFocus')}`)
      break
    case 'game_debug_wire_tracks':
      put(1, `wire tracks ${flag(a, 'enabled') ? 'on' : 'off'}`)
      put(2, session(a) ? `session=${session(a)}` : undefined)
      break

    case 'game_create':
      put(1, session(a) ? `create game ${session(a)}` : 'create game')
      put(2, `player=${player(a) ?? '?'} pieces=${num(a, 'pieceCount') ?? '?'}`)
      put(
        3,
        `cols=${num(a, 'cols') ?? '?'} rows=${num(a, 'rows') ?? '?'} seed=${num(a, 'seed') ?? '?'}`,
      )
      break
    case 'game_join':
      put(
        1,
        tab(a) && session(a)
          ? `from tab ${tab(a)} to session ${session(a)}`
          : session(a)
            ? `join session ${session(a)}`
            : 'join game',
      )
      put(2, player(a) ? `player=${player(a)}` : undefined)
      put(
        3,
        `transport=${num(a, 'negotiatedTransport') ?? '?'} players=${num(a, 'playerCount') ?? '?'}`,
      )
      break
    case 'game_leave':
      put(1, session(a) ? `leave session ${session(a)}` : 'leave game')
      put(2, player(a) ? `player=${player(a)}` : undefined)
      break
    case 'game_get':
      put(1, session(a) ? `get game ${session(a)}` : 'get game')
      put(
        2,
        `found=${str(a, 'found') ?? '!'} expired=${str(a, 'expired') ?? '?'}`,
      )
      put(3, `cols=${num(a, 'cols') ?? '?'} rows=${num(a, 'rows') ?? '?'}`)
      break
    case 'game_play_dial':
      put(1, `dial play → ${str(a, 'transport') ?? '?'}`)
      put(
        2,
        `wtSupported=${flag(a, 'wtSupported')} wtEnabled=${flag(a, 'wtEnabled')}`,
      )
      put(3, `hasWtUrl=${flag(a, 'hasWebTransportUrl')}`)
      break
    case 'game_play_webtransport_failed':
      put(1, `WT failed: ${str(a, 'reason') ?? '?'}`)
      put(2, str(a, 'urlHost') ? `host=${str(a, 'urlHost')}` : undefined)
      break
    case 'game_play_connect':
      put(1, `play connect ${str(a, 'transport') ?? '?'}`)
      put(2, `session=${session(a) ?? '?'} player=${player(a) ?? '?'}`)
      break
    case 'game_play_close':
      put(1, `play close (${str(a, 'reason') ?? '?'})`)
      put(2, `transport=${str(a, 'transport') ?? '?'}`)
      put(3, `session=${session(a) ?? '?'}`)
      break
    case 'game_session_live':
      put(1, 'session live')
      put(
        2,
        `session=${session(a) ?? '?'} players=${num(a, 'playerCount') ?? '?'}`,
      )
      put(3, `boardPieces=${num(a, 'boardPieces') ?? '?'}`)
      break
    case 'game_session_expired':
      put(1, 'session expired')
      put(2, `status=${str(a, 'status') ?? '?'} code=${str(a, 'code') ?? '?'}`)
      break
    case 'game_session_error':
      put(1, `session error: ${str(a, 'message') ?? str(a, 'code') ?? '?'}`)
      put(2, `status=${str(a, 'status') ?? '?'} code=${str(a, 'code') ?? '?'}`)
      break
    case 'game_play_welcome':
      put(1, 'welcome')
      put(
        2,
        `transport=${str(a, 'transport') ?? '?'} players=${num(a, 'playerCount') ?? '?'}`,
      )
      put(
        3,
        `holdings=${num(a, 'holdingCount') ?? '?'} boardPieces=${num(a, 'boardPieces') ?? '?'}`,
      )
      break
    case 'game_session_clock_regressed':
      put(1, `clock regressed ${num(a, 'regressionMs') ?? '?'}ms`)
      put(2, `${num(a, 'previousMs') ?? '?'}→${num(a, 'offeredMs') ?? '?'} ms`)
      put(3, `serverSeq=${str(a, 'serverSeq') ?? '?'}`)
      break
    case 'game_session_clock_catch_up':
      put(1, `clock catch-up ${num(a, 'jumpMs') ?? '?'}ms`)
      put(2, `${num(a, 'previousMs') ?? '?'}→${num(a, 'offeredMs') ?? '?'} ms`)
      put(3, `serverSeq=${str(a, 'serverSeq') ?? '?'}`)
      break
    case 'game_claim_send':
      put(1, `claim send pieces=${num(a, 'pieceCount') ?? '?'}`)
      put(
        2,
        `anchor=${num(a, 'anchorPieceIndex') ?? '?'} id=${num(a, 'clientClaimId') ?? '?'}`,
      )
      break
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
      break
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
      break
    case 'game_merge_result':
      put(1, `merge ${flag(a, 'accepted') ? 'ok' : 'denied'}`)
      put(2, `resultingGroupId=${num(a, 'resultingGroupId') ?? '?'}`)
      put(3, str(a, 'rejectReason'))
      break
    case 'game_resync_send':
      put(1, 'resync')
      put(
        2,
        `lastTickId=${num(a, 'lastTickId') ?? '?'} lastBoardRev=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      break
    case 'game_presence':
      put(1, 'presence')
      put(
        2,
        `players=${num(a, 'playerCount') ?? '?'} removed=${num(a, 'removed') ?? '?'}`,
      )
      break
    case 'game_event':
      put(1, `game event kind=${str(a, 'kind') ?? '?'}`)
      put(2, `hasBoard=${flag(a, 'hasBoard')}`)
      break
    case 'game_heartbeat_slow':
      put(1, `heartbeat slow rtt=${num(a, 'rttMs') ?? '?'}ms`)
      break
    case 'game_relay_tick_envelope':
      put(1, 'tick envelope (hidden tab)')
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(3, str(a, SESSION_ELAPSED_MS_ATTR))
      break
    case 'game_world_ready':
      put(1, `world ready ${str(a, 'transport') ?? '?'}`)
      put(2, `session=${session(a) ?? '?'} player=${player(a) ?? '?'}`)
      put(3, `boardPieces=${num(a, 'boardPieces') ?? '?'}`)
      break
    case 'game_world_connect_failed':
      put(1, `world connect failed: ${str(a, 'message') ?? '?'}`)
      put(2, `session=${session(a) ?? '?'}`)
      break
    case 'game_world_stream_stale':
      put(
        1,
        `world stale ${num(a, 'staleMs') ?? '?'}ms (${str(a, 'reason') ?? '?'})`,
      )
      put(2, `tabHidden=${flag(a, 'tabHidden')}`)
      break
    case 'game_sync_profile_mismatch':
      put(1, 'sync profile mismatch')
      put(2, `local=${str(a, 'localProfile') ?? '?'}`)
      put(3, `server=${str(a, 'serverProfile') ?? '?'}`)
      break
    case 'game_tick_stale':
      put(1, `tick stale (${str(a, 'reason') ?? 'regressed'})`)
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `lastTick=${num(a, 'lastTickId') ?? '?'} lastBoardRev=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      break
    case 'game_tick_drop_not_ready':
      put(1, 'tick dropped (board not ready)')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(
        3,
        `geo=${flag(a, 'hasGeo')} board=${flag(a, 'hasBoard')} hidden=${flag(a, 'tabHidden')}`,
      )
      break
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
      break
    case 'game_tick_piece_rev_stale':
      put(1, 'skipped stale piece rev')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `skipped=${num(a, 'skippedPieces') ?? '?'}`)
      break
    case 'game_tick_relay_local_kept':
      put(1, 'kept relay-local pieces')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `kept=${num(a, 'keptPieces') ?? '?'}`)
      break
    case 'game_wire_cursor_tick_rejected':
      put(1, `cursor tick rejected jump=${num(a, 'jumpPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} tick=${num(a, 'tickId') ?? '?'}`,
      )
      put(3, pairXY(a, 'wireX', 'wireY'))
      break
    case 'game_pose_snapshot':
      put(1, 'pose snapshot applied')
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `players=${num(a, 'playerCount') ?? '?'} pieces=${num(a, 'pieceCount') ?? '?'}`,
      )
      break
    case 'game_pose_snapshot_stale':
      put(1, `pose snapshot stale (${str(a, 'reason') ?? '?'})`)
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `lastTick=${num(a, 'lastTickId') ?? '?'} lastBoardRev=${num(a, 'lastBoardRev') ?? '?'}`,
      )
      break
    case 'game_pose_snapshot_piece_rev_stale':
      put(1, 'snapshot skipped stale rev')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `skipped=${num(a, 'skippedPieces') ?? '?'}`)
      break
    case 'game_pose_snapshot_relay_local_kept':
      put(1, 'snapshot kept relay-local')
      put(2, `tick=${num(a, 'tickId') ?? '?'}`)
      put(3, `kept=${num(a, 'keptPieces') ?? '?'}`)
      break
    case 'game_relay_tick_ingress':
      put(1, 'relay tick ingress')
      put(2, `tick=${num(a, 'tickId') ?? '?'} rev=${num(a, 'boardRev') ?? '?'}`)
      put(
        3,
        `interArrivalMs=${str(a, 'interArrivalMs') ?? '?'} sessMs=${str(a, SESSION_ELAPSED_MS_ATTR) ?? '?'}`,
      )
      break
    case 'game_relay_wire_cursor':
      put(1, pairXY(a, 'wireX', 'wireY'))
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} tick=${num(a, 'tickId') ?? '?'}`,
      )
      put(
        3,
        `cursorStale=${flag(a, 'cursorMotionStale')} heldStale=${flag(a, 'heldMotionStale')}`,
      )
      break
    case 'relay_connect':
      put(1, `relay probe → ${str(a, 'transport') ?? '?'}`)
      put(2, `wtEnabled=${flag(a, 'wtEnabled')}`)
      break
    case 'relay_start':
      put(1, 'relay start')
      break
    case 'relay_stop':
      put(1, 'relay stop')
      break

    case 'game_wire_hold_offset_drift':
      put(1, `hold offset drift ${num(a, 'driftPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} tick=${num(a, 'tickId') ?? '?'}`,
      )
      put(3, pairXY(a, 'wireCursorX', 'wireCursorY'))
      break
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
      break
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
      break
    case 'game_presentation_parking':
      put(1, 'parking remote cursor')
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} staleMs=${num(a, 'staleMs') ?? '?'}`,
      )
      put(3, pairXY(a, 'parkX', 'parkY'))
      break
    case 'game_presentation_phase':
      put(1, `phase ${str(a, 'phase') ?? '?'} gap=${num(a, 'gapPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} profile=${str(a, 'syncProfile') ?? '?'}`,
      )
      put(3, str(a, 'pieceid') ? `piece=${str(a, 'pieceid')}` : undefined)
      break
    case 'game_presentation_cursor_stuck':
      put(
        1,
        `cursor stuck ${num(a, 'stuckMs') ?? '?'}ms gap=${num(a, 'gapPx') ?? '?'}px`,
      )
      put(2, `remote=${str(a, 'remotePlayerId') ?? '?'}`)
      put(3, pairXY(a, 'paintedX', 'paintedY'))
      break
    case 'game_presentation_glue_break':
      put(1, `glue break ${num(a, 'glueGapPx') ?? '?'}px`)
      put(
        2,
        `remote=${str(a, 'remotePlayerId') ?? '?'} piece=${str(a, 'pieceid') ?? '?'}`,
      )
      put(3, `gapPx=${num(a, 'gapPx') ?? '?'}`)
      break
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
      break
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
      break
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
      break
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
      break

    case 'cursor_local':
      put(1, flag(a, 'hide') ? 'hide' : (pairXY(a, 'x', 'y') ?? 'cursor'))
      put(2, player(a) ? `player=${player(a)}` : undefined)
      break
    case 'piece_drag_start':
      put(1, `drag start piece=${str(a, 'pieceId') ?? '?'}`)
      put(
        2,
        `group=${str(a, 'group') ?? '?'} ${str(a, 'pointerType') ?? ''}`.trim(),
      )
      put(3, `cruise=${flag(a, 'cruise')}`)
      break
    case 'piece_drag_end':
      put(
        1,
        `drag end piece=${str(a, 'pieceId') ?? '?'} commit=${flag(a, 'commit')}`,
      )
      put(2, `group=${str(a, 'group') ?? '?'}`)
      break
    case 'game_relay_cursor_uplink':
      put(1, pairXY(a, 'x', 'y'))
      put(2, player(a) ? `player=${player(a)}` : undefined)
      put(3, str(a, SESSION_ELAPSED_MS_ATTR))
      break
    case 'game_relay_held_uplink':
      put(
        1,
        pairXY(a, 'heldX', 'heldY')
          ? `held ${pairXY(a, 'heldX', 'heldY')}`
          : 'held uplink',
      )
      put(2, `anchor=${num(a, 'anchorPieceIndex') ?? '?'}`)
      put(3, str(a, SESSION_ELAPSED_MS_ATTR))
      break
    case 'gamepad_install':
      put(1, 'gamepad poller install')
      break
    case 'gamepad_connected':
      put(1, 'gamepad connected')
      break
    case 'gamepad_ui_install':
      put(1, 'gamepad UI nav install')
      break
    case 'gamepad_ui_move_focus':
      put(1, `focus ${str(a, 'direction') ?? '?'}`)
      break
    case 'gamepad_ui_activate':
      put(1, `activate ${str(a, 'tag') ?? 'element'}`)
      put(2, str(a, 'className'))
      break

    case 'game_claim_denied_local':
      put(1, 'local claim denied')
      put(2, `claimId=${num(a, 'clientClaimId') ?? '?'}`)
      put(3, `denied=${num(a, 'denied') ?? '?'}`)
      break
    case 'game_merge_denied_local':
      put(1, 'local merge denied')
      put(2, `mergeId=${num(a, 'clientMergeId') ?? '?'}`)
      put(3, str(a, 'rejectReason'))
      break
    case 'game_force_release':
      put(1, 'force release (server)')
      put(2, session(a) ? `session=${session(a)}` : undefined)
      break
    case 'game_release_send':
      put(1, `release send members=${num(a, 'memberCount') ?? '?'}`)
      put(
        2,
        `tick=${str(a, 'lastWorldTickId') ?? '?'} boardRev=${str(a, 'lastBoardRev') ?? '?'}`,
      )
      put(3, str(a, 'pendingMinBoardRev'))
      break

    default:
      put(1, operationName)
      break
  }

  return out
}

export function mergeSpanDetails(
  operationName: string,
  attrs: OtelAttributes | DetailAttrs,
): Record<string, string | number | boolean> {
  const base = { ...attrs }
  const cleaned = Object.fromEntries(
    Object.entries(base).filter(([, v]) => v !== undefined),
  ) as Record<string, string | number | boolean>
  return { ...cleaned, ...spanDetails(operationName, cleaned) }
}
