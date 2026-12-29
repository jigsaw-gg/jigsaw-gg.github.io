/** Pure canvas drawing. See `dev/architecture.md`. */
export {
  buildAdaptiveStamps,
  paintAdaptiveAuras,
  type AdaptiveAuraPiecePose,
  type AdaptiveAuraStamp,
  type AdaptiveColorGrid,
} from './adaptiveAura/index.ts'
export { canvasDevicePixelRatio, clearCanvas, layoutCanvas } from './canvas.ts'
export { padGroupHighlightBox, type AxisBounds } from './highlight.ts'
export {
  REMOTE_POINTER_ARROW_PATH,
  REMOTE_POINTER_VIEW_SIZE,
  drawRemotePointerArrow,
} from './pointer.ts'
export { drawPiece, turnedCanvasSize } from './piece.ts'
export { paintPuzzleContours } from './puzzleContours.ts'
