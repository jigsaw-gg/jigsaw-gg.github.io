import { PLAYER_ID_ATTR, SESSION_ID_ATTR, withSpan } from '../otel/index.ts'
import type { PuzzleSetup } from '../core/puzzleSetup.ts'
import { GameHttpError, postJson, toSetup, type SetupJson } from './gameHttp.ts'

export { GameHttpError }

/** Absolute dial URLs after resolving JoinGame paths against client bases. */
export interface PlayEndpoints {
  webtransportUrl: string
  websocketUrl: string
}

export interface PieceStateJson {
  pieceIndex: number
  xQ: number
  yQ: number
  groupId: number
  rev: number
  /** Player who last joined this piece into its group. Absent on older boards. */
  connectedByPlayerId?: string
}

export interface BoardSnapshotJson {
  boardRev: string | number
  pieces: PieceStateJson[]
}

export interface PlayerInfoJson {
  playerId: string
  displayName: string
  online: boolean
  /** Joins this player has committed. Absent on older servers. */
  connections?: number
}

export interface CreateGameResult {
  gameId: string
  setup: PuzzleSetup
  cols: number
  rows: number
  expiresAtMs: number
}

export interface JoinGameResult {
  gameId: string
  playerId: string
  setup: PuzzleSetup
  cols: number
  rows: number
  expiresAtMs: number
  board: BoardSnapshotJson | null
  players: PlayerInfoJson[]
  play: PlayEndpoints
  negotiatedTransport: number
  creatorPlayerId: string
}

export async function createGame(input: {
  gameId: string
  creatorPlayerId: string
  creatorDisplayName: string
  setup: PuzzleSetup
  /** From a dev save document. Omitted on a fresh puzzle. */
  rotationEnabled?: boolean
  /** Original save file. The server restores groups and poses from it. */
  saveJson?: string
  /** Dev visual test. Omitted when unset. See `VisualScenario` in game.proto. */
  visualScenario?: number
}): Promise<CreateGameResult> {
  return withSpan(
    'networking',
    'game_create',
    async (span) => {
      span.setAttributes({
        [SESSION_ID_ATTR]: input.gameId,
        [PLAYER_ID_ATTR]: input.creatorPlayerId,
        pieceCount: input.setup.pieceCount,
        seed: input.setup.seed,
      })
      const raw = await postJson<{
        gameId: string
        setup?: SetupJson
        cols: number
        rows: number
        expiresAtMs: number | string
      }>('/v1/game/create', {
        gameId: input.gameId,
        creatorPlayerId: input.creatorPlayerId,
        creatorDisplayName: input.creatorDisplayName,
        setup: {
          imageUrl: input.setup.imageUrl,
          imageWidth: input.setup.imageWidth,
          imageHeight: input.setup.imageHeight,
          pieceCount: input.setup.pieceCount,
          seed: input.setup.seed,
          rotationEnabled: input.rotationEnabled ?? false,
        },
        ...(input.saveJson ? { saveJson: input.saveJson } : {}),
        ...(input.visualScenario
          ? { visualScenario: input.visualScenario }
          : {}),
      })
      const result = {
        gameId: raw.gameId,
        setup: toSetup(raw.setup),
        cols: Number(raw.cols),
        rows: Number(raw.rows),
        expiresAtMs: Number(raw.expiresAtMs),
      }
      span.setAttributes({ cols: result.cols, rows: result.rows })
      return result
    },
    { [SESSION_ID_ATTR]: input.gameId },
  )
}

export interface ImagePaletteJson {
  sampledHex: string
  contrastHex: string
}

const HEX_COLOR = /^#[0-9a-f]{6}$/

/** Server-side outer-band sample. `contrastHex` is the suggested solid cloth. */
export async function analyzeImage(
  imageUrl: string,
): Promise<ImagePaletteJson> {
  return withSpan('networking', 'image_analyze', async (span) => {
    const raw = await postJson<{ sampledHex?: string; contrastHex?: string }>(
      '/v1/image/analyze',
      { imageUrl },
    )
    const sampledHex = raw.sampledHex?.toLowerCase() ?? ''
    const contrastHex = raw.contrastHex?.toLowerCase() ?? ''
    if (!HEX_COLOR.test(sampledHex) || !HEX_COLOR.test(contrastHex)) {
      throw new GameHttpError(
        502,
        'bad_response',
        'Image analysis response missing colors',
      )
    }
    span.setAttribute('contrastHex', contrastHex)
    return { sampledHex, contrastHex }
  })
}

export interface AdaptivePieceHaloJson {
  col: number
  row: number
  originX: number
  originY: number
  width: number
  height: number
  rgba: Uint8ClampedArray
}

export interface AdaptiveBackgroundJson {
  blockSize: number
  imageWidth: number
  imageHeight: number
  cols: number
  rows: number
  cellW: number
  cellH: number
  pieces: AdaptivePieceHaloJson[]
}

/** Server-side per-piece edge brush. Colors are the raw sampled medians. */
export async function analyzeAdaptiveBackground(
  setup: PuzzleSetup,
): Promise<AdaptiveBackgroundJson> {
  return withSpan('networking', 'image_adaptive_background', async (span) => {
    const raw = await postJson<{
      blockSize?: number
      imageWidth?: number
      imageHeight?: number
      cols?: number
      rows?: number
      cellW?: number
      cellH?: number
      pieces?: Array<{
        col?: number
        row?: number
        originX?: number
        originY?: number
        width?: number
        height?: number
        rgbaBase64?: string
      }>
    }>('/v1/image/adaptive-background', {
      imageUrl: setup.imageUrl,
      imageWidth: setup.imageWidth,
      imageHeight: setup.imageHeight,
      pieceCount: setup.pieceCount,
      seed: setup.seed,
    })
    const blockSize = Number(raw.blockSize)
    const pieces = raw.pieces ?? []
    if (!(blockSize >= 1) || pieces.length === 0) {
      throw new GameHttpError(
        502,
        'bad_response',
        'Adaptive background response missing pieces',
      )
    }
    span.setAttribute('pieceCount', pieces.length)
    span.setAttribute('blockSize', blockSize)
    return {
      blockSize,
      imageWidth: Number(raw.imageWidth),
      imageHeight: Number(raw.imageHeight),
      cols: Number(raw.cols),
      rows: Number(raw.rows),
      cellW: Number(raw.cellW),
      cellH: Number(raw.cellH),
      pieces: pieces.map((piece) => {
        const width = Number(piece.width)
        const height = Number(piece.height)
        const rgba = decodeBase64(piece.rgbaBase64 ?? '')
        if (rgba.length !== width * height * 4) {
          throw new GameHttpError(
            502,
            'bad_response',
            'Adaptive background piece raster is the wrong size',
          )
        }
        return {
          col: Number(piece.col),
          row: Number(piece.row),
          originX: Number(piece.originX),
          originY: Number(piece.originY),
          width,
          height,
          rgba,
        }
      }),
    }
  })
}

function decodeBase64(value: string): Uint8ClampedArray {
  const binary = atob(value)
  const out = new Uint8ClampedArray(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

export async function getGame(gameId: string): Promise<{
  setup: PuzzleSetup
  expired: boolean
  cols: number
  rows: number
} | null> {
  return withSpan(
    'networking',
    'game_get',
    async (span) => {
      try {
        const raw = await postJson<{
          setup?: SetupJson
          expired?: boolean
          cols: number
          rows: number
        }>('/v1/game/get', { gameId })
        const result = {
          setup: toSetup(raw.setup),
          expired: Boolean(raw.expired),
          cols: Number(raw.cols),
          rows: Number(raw.rows),
        }
        span.setAttributes({
          expired: result.expired,
          cols: result.cols,
          rows: result.rows,
        })
        return result
      } catch (err) {
        if (
          err instanceof GameHttpError &&
          (err.status === 404 || err.code === 'not_found')
        ) {
          span.setAttribute('found', false)
          return null
        }
        throw err
      }
    },
    { [SESSION_ID_ATTR]: gameId },
  )
}
