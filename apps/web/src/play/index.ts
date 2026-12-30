/** Session composition and proto↔world codecs. See `dev/architecture.md`. */
export { useGameWorld } from './useGameWorld.ts'
export type { RemoteCursor } from './useGameWorld.ts'
export { useGameSession } from './useGameSession.ts'
export type {
  GameSessionState,
  SessionPhase,
  SessionPlayer,
} from './useGameSession.ts'
export { packetToSample, sampleToPacket } from './motionCodec.ts'
export {
  applyTickBoard,
  boardJsonToPlacements,
  placementsToFinalPoses,
} from './applyTick.ts'
export {
  createSessionId,
  normalizeSessionId,
  playInvitePath,
  writeSession,
  type PuzzleSetup,
} from './session.ts'
export { purgeExpiredPuzzleStorage } from './storageTtl.ts'
export {
  analyzeAdaptiveBackground,
  analyzeImage,
  createGame,
  getGame,
  joinGame,
  leaveGame,
  GameHttpError,
  type AdaptiveBackgroundJson,
  type ImagePaletteJson,
} from './lobby.ts'
export { playError } from './errorCodes.ts'
export {
  DEFAULT_UNTANGLE_CONFIG,
  IDLE_UNTANGLE_VOTE,
  type UntangleVoteConfigState,
  type UntangleVoteState,
} from './untangle.ts'
export {
  IDLE_FIX_EDGE_VOTE,
  assembledEdgeGroup,
  type FixEdgeVoteState,
} from './fixEdge.ts'
