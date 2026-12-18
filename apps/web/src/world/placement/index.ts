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
