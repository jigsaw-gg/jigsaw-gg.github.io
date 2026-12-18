/** Pure canvas drawing. See `dev/architecture.md`. */
export {
  paintAdaptiveAuras,
  type AdaptiveAuraPiecePose,
  type AdaptiveAuraStamp,
} from './adaptiveAura/index.ts'
export { canvasDevicePixelRatio, clearCanvas, layoutCanvas } from './canvas.ts'
export { padGroupHighlightBox, type AxisBounds } from './highlight.ts'
export {
  REMOTE_POINTER_ARROW_PATH,
  REMOTE_POINTER_VIEW_SIZE,
  drawRemotePointerArrow,
} from './pointer.ts'
export { drawPiece } from './piece.ts'
