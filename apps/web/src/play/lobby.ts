/** Lobby HTTP for ui — keeps ui off network. */
export {
  analyzeImage,
  createGame,
  getGame,
  GameHttpError,
  type ImagePaletteJson,
  type BoardSnapshotJson,
  type CreateGameResult,
  type JoinGameResult,
  type PlayEndpoints,
} from '../network/gameClient.ts'
export { joinGame, leaveGame, saveGame } from '../network/sessionClient.ts'
