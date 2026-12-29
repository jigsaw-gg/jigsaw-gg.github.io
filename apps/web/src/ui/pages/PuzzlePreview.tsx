import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PuzzleSetup } from '../../core/index.ts'
import { paintPuzzleContours } from '../../draw/index.ts'
import { buildPuzzle } from '../../jigsaw/index.ts'

interface ContainBox {
  left: number
  top: number
  width: number
  height: number
}

export function PuzzlePreview({
  src,
  alt,
  imageSize,
  pieceCount,
  seed,
}: {
  src: string
  alt: string
  imageSize: { width: number; height: number } | null
  pieceCount: number | null
  seed: number
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [box, setBox] = useState<ContainBox | null>(null)
  const puzzle = useMemo(() => {
    if (!imageSize || pieceCount === null) return null
    const setup: PuzzleSetup = {
      imageUrl: src,
      imageWidth: imageSize.width,
      imageHeight: imageSize.height,
      pieceCount,
      seed,
      rotationEnabled: false,
    }
    return buildPuzzle(setup)
  }, [src, imageSize, pieceCount, seed])

  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame || !imageSize) {
      setBox(null)
      return
    }
    const measure = () => {
      setBox(
        containBox(
          frame.clientWidth,
          frame.clientHeight,
          imageSize.width,
          imageSize.height,
        ),
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [imageSize])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !puzzle || !imageSize || !box) return
    paintPuzzleContours(canvas, puzzle, imageSize.width, imageSize.height)
  }, [puzzle, imageSize, box])

  return (
    <div className="setup-preview__frame" ref={frameRef}>
      <img className="setup-preview__image" src={src} alt={alt} />
      {puzzle && box ? (
        <canvas
          ref={canvasRef}
          className="setup-preview__cuts"
          aria-hidden="true"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
        />
      ) : null}
    </div>
  )
}

function containBox(
  frameW: number,
  frameH: number,
  imageW: number,
  imageH: number,
): ContainBox | null {
  if (frameW < 1 || frameH < 1 || imageW < 1 || imageH < 1) return null
  const scale = Math.min(frameW / imageW, frameH / imageH)
  const width = imageW * scale
  const height = imageH * scale
  return {
    left: (frameW - width) / 2,
    top: (frameH - height) / 2,
    width,
    height,
  }
}
