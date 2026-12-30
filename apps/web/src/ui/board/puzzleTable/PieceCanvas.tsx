import { useEffect, useRef } from 'react'
import type { PieceModel } from '../../../jigsaw/index.ts'
import { drawPiece, turnedCanvasSize } from '../../../draw/index.ts'
import {
  wrapTurns,
  type Placement,
  type ScatteredBoard,
} from '../../../world/placement/index.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { pieceGlowRadii, usePieceGlow } from './pieceGlow.ts'

export function PieceCanvas({
  image,
  piece,
  placement,
  layout,
  near,
  pulse,
  offsetX,
  offsetY,
  raised,
  dragging,
  behind,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  image: HTMLImageElement | null
  piece: PieceModel
  placement: Placement
  layout: ScatteredBoard
  near: boolean
  pulse: number
  offsetX: number
  offsetY: number
  raised: boolean
  dragging: boolean
  behind?: boolean
  onPointerDown: (
    event: React.PointerEvent<HTMLCanvasElement>,
    id: string,
  ) => void
  onPointerMove: (event: React.PointerEvent<HTMLCanvasElement>) => void
  onPointerUp: (event: React.PointerEvent<HTMLCanvasElement>) => void
}) {
  const { messages } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { cellW, cellH, pad } = layout
  const rotation = wrapTurns(placement.rotation)
  const uprightW = cellW + pad * 2
  const uprightH = cellH + pad * 2
  const { width, height } = turnedCanvasSize(uprightW, uprightH, rotation)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !image) return
    drawPiece(canvas, image, piece, cellW, cellH, pad, rotation)
  }, [image, piece, cellW, cellH, pad, rotation])

  const glow = usePieceGlow(near, pulse)
  const halo = pieceGlowRadii(cellW, cellH)
  const className = ['piece', dragging ? 'piece--dragging' : '']
    .filter(Boolean)
    .join(' ')
  const shift =
    Math.hypot(offsetX, offsetY) > 0.05
      ? `translate(${offsetX}px, ${offsetY}px)`
      : undefined
  const style: React.CSSProperties & {
    '--piece-glow': number
    '--piece-glow-tight': string
    '--piece-glow-wide': string
  } = {
    left: placement.x + cellW / 2 - width / 2,
    top: placement.y + cellH / 2 - height / 2,
    width,
    height,
    zIndex: behind ? 0 : raised ? 3 : near || glow > 0.04 ? 2 : 1,
    transform: shift,
    '--piece-glow': glow,
    '--piece-glow-tight': `${halo.tight}px`,
    '--piece-glow-wide': `${halo.wide}px`,
  }
  if (glow <= 0.01) style.filter = 'none'

  return (
    <canvas
      ref={canvasRef}
      className={className}
      draggable={false}
      role="img"
      data-piece={placement.id}
      data-near={near ? 'true' : 'false'}
      aria-label={messages.play.piece(piece.row + 1, piece.col + 1)}
      style={style}
      onPointerDown={(event) => onPointerDown(event, placement.id)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    />
  )
}
