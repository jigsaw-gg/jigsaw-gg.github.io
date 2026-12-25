/** Board, placements, motion, cursors (no React/canvas). See `dev/architecture.md`. */
export type {
  BuiltGeometry,
  CursorTarget,
  LocalDrag,
  RemoteCursor,
  RemoteHeld,
  RemotePresentationPhase,
  SyncApi,
} from './models.ts'
export {
  boardsEqual,
  composePaintFrame,
  cursorsEqual,
  sameStrings,
  type RemotePiecePoseOtel,
} from './paintState/index.ts'
export { createLocalInputApi } from './localInput/index.ts'
export {
  applyRemoteTickMaps,
  type WireCursorReject,
} from './remoteFromTick/index.ts'
export {
  acceptWireCursorSample,
  WIRE_TICK_CURSOR_JUMP_PX,
  type WireTickIngressReject,
} from './wireIngress.ts'
export {
  recordWireTraceSamples,
  WireTraceBuffer,
  WIRE_TRACE_RETAIN_MS,
  type WirePieceDelta,
  type WireTraceKind,
  type WireTraceTrack,
} from './wireTraceBuffer.ts'
export { MousePathSmoother } from './mousePathSmoother/index.ts'
export {
  MotionSender,
  MOTION_Q,
  dequantize,
  quantize,
  type MotionPacket,
  type Sample,
} from './motion/index.ts'
export {
  scatterPieces,
  type Placement,
  type Camera,
  type Bounds,
  isPuzzleComplete,
  fitCamera,
  zoomCamera,
  moveGroup,
  clampGroup,
  clockwiseTurns,
  fittedOffset,
  normalizeTurns,
  pieceFootprint,
  rotateGroup,
  turnAboutCell,
  turnVector,
  turnVectorSmooth,
  wrapTurns,
} from './placement/index.ts'
export {
  cursorColor,
  groupMembers,
  idFromIndex,
  pieceIndex,
  parsePieceId,
  overlayGroup,
  touchesPieces,
} from './groups/index.ts'
