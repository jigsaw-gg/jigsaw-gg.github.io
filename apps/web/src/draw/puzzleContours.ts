import type { Point, PuzzleModel } from '../jigsaw/index.ts'
import { clearCanvas, layoutCanvas } from './canvas.ts'

const DARK_STROKE = 'rgba(0, 0, 0, 0.72)'
const LIGHT_STROKE = 'rgba(255, 255, 255, 0.94)'
const DARK_WIDTH = 2.4
const LIGHT_WIDTH = 1.15

/** Stroke every piece outline in image space onto a canvas sized to the preview. */
export function paintPuzzleContours(
  canvas: HTMLCanvasElement,
  puzzle: PuzzleModel,
  imageWidth: number,
  imageHeight: number,
): void {
  const cssWidth = canvas.clientWidth
  const cssHeight = canvas.clientHeight
  if (cssWidth < 1 || cssHeight < 1 || imageWidth < 1 || imageHeight < 1) {
    return
  }
  const ctx = layoutCanvas(canvas, cssWidth, cssHeight)
  if (!ctx) return
  clearCanvas(ctx, cssWidth, cssHeight)
  const scaleX = cssWidth / imageWidth
  const scaleY = cssHeight / imageHeight
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  strokePieces(ctx, puzzle, scaleX, scaleY, DARK_STROKE, DARK_WIDTH)
  strokePieces(ctx, puzzle, scaleX, scaleY, LIGHT_STROKE, LIGHT_WIDTH)
}

function strokePieces(
  ctx: CanvasRenderingContext2D,
  puzzle: PuzzleModel,
  scaleX: number,
  scaleY: number,
  stroke: string,
  width: number,
): void {
  ctx.strokeStyle = stroke
  ctx.lineWidth = width
  for (const piece of puzzle.pieces) {
    trace(ctx, piece.points, scaleX, scaleY)
    ctx.stroke()
  }
}

function trace(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  scaleX: number,
  scaleY: number,
): void {
  const first = points[0]
  if (!first) return
  ctx.beginPath()
  ctx.moveTo(first.x * scaleX, first.y * scaleY)
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index]
    ctx.lineTo(point.x * scaleX, point.y * scaleY)
  }
  ctx.closePath()
}
