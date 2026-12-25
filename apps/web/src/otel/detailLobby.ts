import { WEB_COMMIT_SHA_ATTR } from './attrs.ts'
import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { flag, num, pairXY, player, session, str, tab } from './detailFormat.ts'

export function fillLobbyDetails(
  operationName: string,
  attrs: DetailAttrs,
  put: DetailPut,
): boolean {
  const a = attrs
  switch (operationName) {
    case 'app_document_ready':
      put(1, 'document ready')
      put(2, tab(a) ? `tab=${tab(a)}` : undefined)
      return true
    case 'app_bootstrap':
      put(1, 'app bootstrap')
      put(2, tab(a) ? `tab=${tab(a)}` : undefined)
      return true
    case 'otel_startup':
      put(1, 'otel sdk startup')
      put(2, tab(a) ? `tab=${tab(a)}` : undefined)
      put(3, str(a, WEB_COMMIT_SHA_ATTR))
      return true
    case 'puzzle_create':
      put(1, session(a) ? `create session ${session(a)}` : 'create session')
      put(
        2,
        `pieces=${num(a, 'pieceCount') ?? '?'} seed=${num(a, 'seed') ?? '?'}`,
      )
      return true
    case 'puzzle_create_failed':
      put(1, `create failed: ${str(a, 'message') ?? 'unknown'}`)
      put(2, `status=${str(a, 'status') ?? '?'} code=${str(a, 'code') ?? '?'}`)
      return true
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
      return true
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
      return true
    case 'puzzle_group_merge':
      put(1, `local group merge → ${str(a, 'group') ?? '?'}`)
      put(2, `from neighbor ${str(a, 'neighborGroup') ?? '?'}`)
      return true
    case 'puzzle_snap':
      put(1, `snap piece ${str(a, 'pieceid') ?? str(a, 'pieceId') ?? '?'}`)
      put(2, pairXY(a, 'x', 'y'))
      return true
    case 'game_tab_focus':
      put(1, `tab focus: ${str(a, 'reason') ?? '?'}`)
      put(2, `hidden=${flag(a, 'hidden')} focus=${flag(a, 'hasFocus')}`)
      put(3, str(a, 'visibilityState'))
      return true
    case 'game_otel_export_pulse':
      put(1, 'unfocused export pulse')
      put(2, `msSinceLastTick=${str(a, 'msSinceLastTick') ?? '?'}`)
      put(3, `hidden=${flag(a, 'hidden')} focus=${flag(a, 'hasFocus')}`)
      return true
    case 'game_debug_wire_tracks':
      put(1, `wire tracks ${flag(a, 'enabled') ? 'on' : 'off'}`)
      put(2, session(a) ? `session=${session(a)}` : undefined)
      return true

    case 'game_create':
      put(1, session(a) ? `create game ${session(a)}` : 'create game')
      put(2, `player=${player(a) ?? '?'} pieces=${num(a, 'pieceCount') ?? '?'}`)
      put(
        3,
        `cols=${num(a, 'cols') ?? '?'} rows=${num(a, 'rows') ?? '?'} seed=${num(a, 'seed') ?? '?'}`,
      )
      return true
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
      return true
    case 'game_leave':
      put(1, session(a) ? `leave session ${session(a)}` : 'leave game')
      put(2, player(a) ? `player=${player(a)}` : undefined)
      return true
    case 'game_get':
      put(1, session(a) ? `get game ${session(a)}` : 'get game')
      put(
        2,
        `found=${str(a, 'found') ?? '!'} expired=${str(a, 'expired') ?? '?'}`,
      )
      put(3, `cols=${num(a, 'cols') ?? '?'} rows=${num(a, 'rows') ?? '?'}`)
      return true
    case 'game_play_dial':
      put(1, `dial play → ${str(a, 'transport') ?? '?'}`)
      put(
        2,
        `wtSupported=${flag(a, 'wtSupported')} wtEnabled=${flag(a, 'wtEnabled')}`,
      )
      put(
        3,
        `hasWtUrl=${flag(a, 'hasWebTransportUrl')} forceWs=${flag(a, 'forceWebsocket')}`,
      )
      return true
    case 'game_play_webtransport_failed':
      put(1, `WT failed: ${str(a, 'reason') ?? '?'}`)
      put(2, str(a, 'urlHost') ? `host=${str(a, 'urlHost')}` : undefined)
      return true
    case 'game_play_connect':
      put(1, `play connect ${str(a, 'transport') ?? '?'}`)
      put(2, `session=${session(a) ?? '?'} player=${player(a) ?? '?'}`)
      return true
    case 'game_play_close':
      put(1, `play close (${str(a, 'reason') ?? '?'})`)
      put(2, `transport=${str(a, 'transport') ?? '?'}`)
      put(3, `session=${session(a) ?? '?'}`)
      return true
    case 'game_session_live':
      put(1, 'session live')
      put(
        2,
        `session=${session(a) ?? '?'} players=${num(a, 'playerCount') ?? '?'}`,
      )
      put(3, `boardPieces=${num(a, 'boardPieces') ?? '?'}`)
      return true
    case 'game_session_expired':
      put(1, 'session expired')
      put(2, `status=${str(a, 'status') ?? '?'} code=${str(a, 'code') ?? '?'}`)
      return true
    case 'game_session_error':
      put(1, `session error: ${str(a, 'message') ?? str(a, 'code') ?? '?'}`)
      put(2, `status=${str(a, 'status') ?? '?'} code=${str(a, 'code') ?? '?'}`)
      return true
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
      return true
    default:
      return false
  }
}
