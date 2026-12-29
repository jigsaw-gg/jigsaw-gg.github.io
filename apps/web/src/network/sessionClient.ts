import { PLAYER_ID_ATTR, SESSION_ID_ATTR, withSpan } from '../otel/index.ts'
import {
  GAME_WEBSOCKET_BASE,
  GAME_WEBTRANSPORT_BASE,
  resolvePlayUrl,
} from '../core/config.ts'
import { GameHttpError, postJson, toSetup, type SetupJson } from './gameHttp.ts'
import type {
  BoardSnapshotJson,
  JoinGameResult,
  PlayEndpoints,
  PlayerInfoJson,
} from './gameClient.ts'

/** Wire shape from JoinGame (path-only preferred; legacy absolute still accepted). */
type RawPlayEndpoints = {
  webtransportPath?: string
  websocketPath?: string
  /** @deprecated absolute URL; host/port ignored — path+query kept */
  webtransportUrl?: string
  /** @deprecated absolute URL; host/port ignored — path+query kept */
  websocketUrl?: string
}

function resolvePlayEndpoints(
  raw: RawPlayEndpoints | undefined,
): PlayEndpoints {
  const wtPath = raw?.webtransportPath ?? raw?.webtransportUrl ?? ''
  const wsPath = raw?.websocketPath ?? raw?.websocketUrl ?? ''
  const websocketUrl = resolvePlayUrl(GAME_WEBSOCKET_BASE, wsPath)
  if (!websocketUrl) {
    throw new GameHttpError(
      502,
      'bad_response',
      'Join response missing play websocket path',
    )
  }
  return {
    webtransportUrl: resolvePlayUrl(GAME_WEBTRANSPORT_BASE, wtPath),
    websocketUrl,
  }
}

export async function saveGame(input: {
  gameId: string
  playerId: string
}): Promise<{ saveJson: string; filename: string }> {
  return withSpan(
    'networking',
    'game_save',
    async (span) => {
      span.setAttributes({
        [SESSION_ID_ATTR]: input.gameId,
        [PLAYER_ID_ATTR]: input.playerId,
      })
      const raw = await postJson<{ saveJson?: string; filename?: string }>(
        '/v1/game/save',
        { gameId: input.gameId, playerId: input.playerId },
      )
      if (typeof raw.saveJson !== 'string' || raw.saveJson === '') {
        throw new GameHttpError(
          502,
          'bad_response',
          'Save response missing document',
        )
      }
      return {
        saveJson: raw.saveJson,
        filename: raw.filename || `jigsaw-${input.gameId}.json`,
      }
    },
    { [SESSION_ID_ATTR]: input.gameId },
  )
}

export async function joinGame(input: {
  gameId: string
  playerId: string
  displayName: string
  preferredTransport?: number
  observer?: boolean
}): Promise<JoinGameResult> {
  return withSpan(
    'networking',
    'game_join',
    async (span) => {
      span.setAttributes({
        [SESSION_ID_ATTR]: input.gameId,
        [PLAYER_ID_ATTR]: input.playerId,
      })
      const raw = await postJson<{
        gameId: string
        playerId: string
        setup?: SetupJson
        cols: number
        rows: number
        expiresAtMs: number | string
        board?: BoardSnapshotJson
        players?: PlayerInfoJson[]
        play?: RawPlayEndpoints
        negotiatedTransport?: number
        creatorPlayerId?: string
        observer?: boolean
      }>('/v1/game/join', {
        gameId: input.gameId,
        playerId: input.playerId,
        displayName: input.displayName,
        // TRANSPORT_PREFERENCE_AUTO
        preferredTransport: input.preferredTransport ?? 3,
        observer: input.observer === true,
      })
      const play = resolvePlayEndpoints(raw.play)
      const result: JoinGameResult = {
        gameId: raw.gameId,
        playerId: raw.playerId,
        setup: toSetup(raw.setup),
        cols: Number(raw.cols),
        rows: Number(raw.rows),
        expiresAtMs: Number(raw.expiresAtMs),
        board: raw.board ?? null,
        players: raw.players ?? [],
        play,
        negotiatedTransport: Number(raw.negotiatedTransport ?? 0),
        creatorPlayerId: raw.creatorPlayerId ?? '',
        observer: Boolean(raw.observer),
      }
      span.setAttributes({
        cols: result.cols,
        rows: result.rows,
        boardPieces: result.board?.pieces.length ?? 0,
        playerCount: result.players.length,
        negotiatedTransport: result.negotiatedTransport,
        hasWebTransport: Boolean(result.play.webtransportUrl),
        wtBase: GAME_WEBTRANSPORT_BASE,
        wsBase: GAME_WEBSOCKET_BASE,
      })
      return result
    },
    { [SESSION_ID_ATTR]: input.gameId, [PLAYER_ID_ATTR]: input.playerId },
  )
}

export async function leaveGame(
  gameId: string,
  playerId: string,
): Promise<void> {
  await withSpan(
    'networking',
    'game_leave',
    async () => {
      try {
        await postJson('/v1/game/leave', { gameId, playerId })
      } catch {
        // Best-effort on unload / unmount.
      }
    },
    { [SESSION_ID_ATTR]: gameId, [PLAYER_ID_ATTR]: playerId },
  )
}
