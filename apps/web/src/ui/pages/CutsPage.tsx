import { useEffect, useReducer, useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import {
  downloadCutsFile,
  parseCuts,
  parseLayout,
  serializeCuts,
  type CutPoint,
} from './cutsFile.ts'

const BOARD = 1000
const MIN_STEP = 0.0035
const HISTORY = 40

interface HoveredPiece {
  x: number
  y: number
  number: number
}

interface Snapshot {
  layoutText: string
  cols: number
  rows: number
  cuts: CutPoint[][]
}

interface DrawState extends Snapshot {
  past: Snapshot[]
}

type DrawAction =
  | { type: 'text'; value: string }
  | { type: 'stroke'; stroke: CutPoint[] }
  | { type: 'undo' }
  | { type: 'clear' }
  | { type: 'load'; cols: number; rows: number; cuts: CutPoint[][] }

const INITIAL_DRAW: DrawState = {
  layoutText: '4x3',
  cols: 4,
  rows: 3,
  cuts: [],
  past: [],
}

function drawReducer(state: DrawState, action: DrawAction): DrawState {
  switch (action.type) {
    case 'text': {
      const parsed = parseLayout(action.value)
      return {
        ...state,
        layoutText: action.value,
        cols: parsed?.cols ?? state.cols,
        rows: parsed?.rows ?? state.rows,
      }
    }
    case 'stroke': {
      if (action.stroke.length < 2) return state
      return {
        ...state,
        cuts: [...state.cuts, action.stroke],
        past: remember(state),
      }
    }
    case 'undo': {
      const previous = state.past[state.past.length - 1]
      if (!previous) return state
      return { ...previous, past: state.past.slice(0, -1) }
    }
    case 'clear': {
      if (state.cuts.length === 0) return state
      return { ...state, cuts: [], past: remember(state) }
    }
    case 'load':
      return {
        layoutText: `${action.cols}x${action.rows}`,
        cols: action.cols,
        rows: action.rows,
        cuts: action.cuts,
        past: remember(state),
      }
  }
}

function remember(state: DrawState): Snapshot[] {
  return [
    ...state.past,
    {
      layoutText: state.layoutText,
      cols: state.cols,
      rows: state.rows,
      cuts: state.cuts,
    },
  ].slice(-HISTORY)
}

export function CutsPage() {
  const { messages } = useI18n()
  const text = messages.cuts
  const [gridOpacity, setGridOpacity] = useState(45)
  const [cutsOpacity, setCutsOpacity] = useState(100)
  const [draw, dispatch] = useReducer(drawReducer, INITIAL_DRAW)
  const [draft, setDraft] = useState<CutPoint[] | null>(null)
  const [hover, setHover] = useState<HoveredPiece | null>(null)
  const [loadError, setLoadError] = useState(false)
  const draftRef = useRef<CutPoint[] | null>(null)

  const { cols, rows, layoutText } = draw
  const parsed = parseLayout(layoutText)
  const strokes = draft ? [...draw.cuts, draft] : draw.cuts

  function onLayout(value: string) {
    dispatch({ type: 'text', value })
    setLoadError(false)
  }

  function onPointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    const svg = event.currentTarget
    const read = readPointer(svg, event)
    const stroke = [read.point]
    draftRef.current = stroke
    setDraft(stroke)
    setHover(pieceAt(read, cols, rows))
    setLoadError(false)
    try {
      svg.setPointerCapture(event.pointerId)
    } catch {
      // Capture is optional; the stroke still follows the pointer over the sheet.
    }
  }

  function onPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const svg = event.currentTarget
    const read = readPointer(svg, event)
    setHover((current) => {
      const next = pieceAt(read, cols, rows)
      if (samePiece(current, next)) return current
      return next
    })
    const current = draftRef.current
    if (!current) return
    const last = current[current.length - 1]
    if (last && !farEnough(last, read.point)) return
    const next = [...current, read.point]
    draftRef.current = next
    setDraft(next)
  }

  function onPointerUp(event: React.PointerEvent<SVGSVGElement>) {
    finishStroke(event.currentTarget, event)
  }

  function finishStroke(
    svg: SVGSVGElement,
    event: React.PointerEvent<SVGSVGElement>,
  ) {
    const stroke = draftRef.current
    draftRef.current = null
    setDraft(null)
    if (stroke && stroke.length >= 2) dispatch({ type: 'stroke', stroke })
    try {
      if (svg.hasPointerCapture(event.pointerId)) {
        svg.releasePointerCapture(event.pointerId)
      }
    } catch {
      // The pointer may already have been released.
    }
    setHover(pieceAt(readPointer(svg, event), cols, rows))
  }

  function onPointerLeave() {
    if (draftRef.current) return
    setHover(null)
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'z' && event.key !== 'Z') return
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey) return
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      ) {
        return
      }
      event.preventDefault()
      dispatch({ type: 'undo' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function onSave() {
    const body = serializeCuts({ cols, rows, cuts: draw.cuts })
    downloadCutsFile(`cuts-${cols}x${rows}.json`, body)
  }

  async function onLoad(file: File) {
    const drawing = parseCuts(await file.text())
    if (!drawing) {
      setLoadError(true)
      return
    }
    setLoadError(false)
    dispatch({
      type: 'load',
      cols: drawing.cols,
      rows: drawing.rows,
      cuts: drawing.cuts,
    })
    setHover(null)
  }

  const gridLines = linesFor(cols, rows)
  const cellW = BOARD / cols
  const cellH = BOARD / rows

  return (
    <main className="page page--cuts">
      <h1>{text.title}</h1>
      <p className="lede">{text.lede}</p>

      <div className="cuts-controls">
        <label className="field">
          <span>{text.pieces}</span>
          <input
            value={layoutText}
            onChange={(event) => onLayout(event.target.value)}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="6x4"
            aria-invalid={parsed ? undefined : true}
          />
          <p className="field__hint">
            {parsed
              ? `${parsed.cols} × ${parsed.rows} · ${messages.puzzles.pieceCount(parsed.cols * parsed.rows)}`
              : text.piecesHint}
          </p>
        </label>
        <label className="field">
          <span>
            {text.gridOpacity} · {gridOpacity}%
          </span>
          <input
            className="cuts-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={gridOpacity}
            onChange={(event) => setGridOpacity(Number(event.target.value))}
          />
        </label>
        <label className="field">
          <span>
            {text.cutsOpacity} · {cutsOpacity}%
          </span>
          <input
            className="cuts-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={cutsOpacity}
            onChange={(event) => setCutsOpacity(Number(event.target.value))}
          />
        </label>
      </div>

      <p className="field__hint cuts-draw-hint">{text.drawHint}</p>
      <div className="cuts-sheet">
        <svg
          className="cuts-board"
          viewBox={`0 0 ${BOARD} ${BOARD}`}
          aria-label={text.drawHint}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={onPointerLeave}
          onContextMenu={(event) => event.preventDefault()}
        >
          <rect className="cuts-board__paper" width={BOARD} height={BOARD} />
          {hover ? (
            <rect
              className="cuts-board__hover"
              x={(hover.x - 1) * cellW}
              y={(hover.y - 1) * cellH}
              width={cellW}
              height={cellH}
            />
          ) : null}
          <g className="cuts-board__grid" opacity={gridOpacity / 100}>
            {gridLines.map(({ key, ...line }) => (
              <line
                key={key}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
              />
            ))}
          </g>
          <g className="cuts-board__cuts" opacity={cutsOpacity / 100}>
            {strokes.map((stroke, index) => (
              <polyline key={index} points={svgPoints(stroke)} />
            ))}
          </g>
        </svg>
      </div>

      <div className="cuts-status" role="status" aria-live="polite">
        <div>
          <span>{text.position}</span>
          <strong>{hover ? `${hover.x}:${hover.y}` : text.empty}</strong>
        </div>
        <div>
          <span>{text.piece}</span>
          <strong>{hover ? String(hover.number) : text.empty}</strong>
        </div>
      </div>

      <div className="cuts-actions">
        <button
          type="button"
          className="button"
          onClick={() => dispatch({ type: 'undo' })}
          disabled={draw.past.length === 0}
        >
          {text.undo}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => dispatch({ type: 'clear' })}
          disabled={draw.cuts.length === 0}
        >
          {text.clear}
        </button>
        <button
          type="button"
          className="button button--primary"
          onClick={onSave}
        >
          {text.save}
        </button>
        <label className="button">
          {text.load}
          <input
            className="dev-load__file"
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void onLoad(file)
            }}
          />
        </label>
      </div>

      {loadError ? (
        <p className="banner banner--error" role="alert">
          {text.loadError}
        </p>
      ) : null}
    </main>
  )
}

function linesFor(
  cols: number,
  rows: number,
): { key: string; x1: number; y1: number; x2: number; y2: number }[] {
  const lines = []
  for (let col = 0; col <= cols; col += 1) {
    const x = (col / cols) * BOARD
    lines.push({ key: `v${col}`, x1: x, y1: 0, x2: x, y2: BOARD })
  }
  for (let row = 0; row <= rows; row += 1) {
    const y = (row / rows) * BOARD
    lines.push({ key: `h${row}`, x1: 0, y1: y, x2: BOARD, y2: y })
  }
  return lines
}

function svgPoints(stroke: CutPoint[]): string {
  return stroke
    .map((point) => `${point.x * BOARD},${point.y * BOARD}`)
    .join(' ')
}

function readPointer(
  svg: SVGSVGElement,
  event: React.PointerEvent<SVGSVGElement>,
): { point: CutPoint; inside: boolean } {
  const rect = svg.getBoundingClientRect()
  const x = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0
  const y = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0
  return {
    point: { x: clamp01(x), y: clamp01(y) },
    inside: x >= 0 && y >= 0 && x <= 1 && y <= 1,
  }
}

function pieceAt(
  read: { point: CutPoint; inside: boolean },
  cols: number,
  rows: number,
): HoveredPiece | null {
  if (!read.inside) return null
  const col = Math.min(cols - 1, Math.floor(read.point.x * cols))
  const row = Math.min(rows - 1, Math.floor(read.point.y * rows))
  return { x: col + 1, y: row + 1, number: row * cols + col + 1 }
}

function samePiece(left: HoveredPiece | null, right: HoveredPiece | null) {
  if (left === right) return true
  if (!left || !right) return false
  return (
    left.x === right.x && left.y === right.y && left.number === right.number
  )
}

function farEnough(left: CutPoint, right: CutPoint): boolean {
  return Math.hypot(left.x - right.x, left.y - right.y) >= MIN_STEP
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}
