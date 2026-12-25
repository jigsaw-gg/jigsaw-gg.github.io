import type { PieceModel, Point } from '../jigsaw/index.ts'
import { wrapTurns } from '../world/placement/index.ts'
import { clearCanvas, layoutCanvas } from './canvas.ts'
import { paintBevel } from './pieceBevel.ts'

export function drawPiece(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  piece: PieceModel,
  cellW: number,
  cellH: number,
  pad: number,
  rotation = 0,
): void {
  const turns = wrapTurns(rotation)
  const uprightW = cellW + pad * 2
  const uprightH = cellH + pad * 2
  const { width, height } = turnedCanvasSize(uprightW, uprightH, turns)
  const ctx = layoutCanvas(canvas, width, height)
  if (!ctx) return
  clearCanvas(ctx, width, height)
  // Draw the upright piece turned about the canvas centre (clockwise on screen).
  ctx.translate(width / 2, height / 2)
  ctx.rotate((turns * Math.PI) / 2)
  ctx.translate(-uprightW / 2, -uprightH / 2)
  const originX = piece.col * cellW - pad
  const originY = piece.row * cellH - pad
  trace(ctx, piece.points, originX, originY)
  ctx.save()
  ctx.clip()
  ctx.drawImage(image, -originX, -originY)
  paintBevel(ctx, piece.points, originX, originY, cellW, cellH, turns)
  ctx.restore()
}

/** Axis-aligned canvas that still holds the piece at this continuous turn. */
export function turnedCanvasSize(
  uprightW: number,
  uprightH: number,
  turns: number,
): { width: number; height: number } {
  const rad = wrapTurns(turns) * (Math.PI / 2)
  const c = Math.abs(Math.cos(rad))
  const s = Math.abs(Math.sin(rad))
  return {
    width: uprightW * c + uprightH * s,
    height: uprightW * s + uprightH * c,
  }
}

function trace(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  originX: number,
  originY: number,
): void {
  const first = points[0]
  if (!first) return
  ctx.beginPath()
  ctx.moveTo(first.x - originX, first.y - originY)
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index]
    ctx.lineTo(point.x - originX, point.y - originY)
  }
  ctx.closePath()
}
