/** Raw client↔server transport and lobby HTTP. See `dev/architecture.md`. */
export {
  analyzeAdaptiveBackground,
  analyzeImage,
  createGame,
  getGame,
  GameHttpError,
  type AdaptiveBackgroundJson,
  type ImagePaletteJson,
  type BoardSnapshotJson,
  type CreateGameResult,
  type JoinGameResult,
  type PieceStateJson,
  type PlayEndpoints,
  type PlayerInfoJson,
} from './gameClient.ts'
export { joinGame, leaveGame, saveGame } from './sessionClient.ts'
export {
  asWritableBytes,
  encodeStreamFrame,
  payloadToBytes,
  StreamFrameReader,
} from './framing.ts'
export {
  dialPlayTransport,
  type DialPlayTransportOptions,
  type PlayTransport,
  type PlayTransportHandlers,
  type PlayTransportKind,
} from './playTransport.ts'
export { GameSyncSession, type SyncHandlers } from './syncSession.ts'
