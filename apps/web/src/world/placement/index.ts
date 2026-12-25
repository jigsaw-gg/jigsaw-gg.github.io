export {
  pieceId,
  type Bounds,
  type Camera,
  type NearPair,
  type Placement,
  type ScatteredBoard,
  nearIncludes,
} from './types.ts'
export { scatterPieces } from './scatter.ts'
export {
  clockwiseTurns,
  fittedOffset,
  normalizeTurns,
  pieceFootprint,
  rotateGroup,
  turnAboutCell,
  turnVector,
  turnVectorSmooth,
  wrapTurns,
} from './rotation.ts'
export {
  approachLimits,
  clampGroup,
  isPuzzleComplete,
  moveGroup,
  pullToNeighbors,
} from './snap.ts'
export {
  cameraLimits,
  fitCamera,
  pieceBounds,
  playArea,
  zoomCamera,
} from './camera.ts'
