import { useCallback, useMemo, useRef, useState } from 'react'
import { readCheatPref } from '../../../debug/cheatPref.ts'
import type { NearPair, Placement } from '../../../world/placement/index.ts'
import type { HandoverView, ThumbStickView } from './boardChrome.tsx'
import type {
  ActiveCruise,
  Drag,
  Pan,
  SlideOffset,
} from './puzzleTableShared.ts'
import { wirePuzzleTableInput } from './puzzleTableInputWire.ts'
import type { PuzzleTableInputState } from './puzzleTableInputState.ts'
import type { PuzzleTableBoard } from './usePuzzleTableBoard.ts'

export function usePuzzleTableInteraction(
  board: PuzzleTableBoard,
  active: boolean,
  onPointer: (x: number, y: number) => void,
  onDrag: (placements: Placement[], anchorId: string) => void,
  onRotate: (anchorId: string, quarterTurns: number) => void,
  onDragEnd: (placements: Placement[]) => void,
  onDragCancel: () => void,
  rotationEnabled: boolean,
  untangleAnimating = false,
  fixedGroup: string | null = null,
) {
  const [near, setNear] = useState<NearPair | null>(null)
  const [pulses, setPulses] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  )
  const [frontGroup, setFrontGroup] = useState<string | null>(null)
  const [dragGroup, setDragGroup] = useState<string | null>(null)
  const [padGroup, setPadGroup] = useState<string | null>(null)
  const [padHoverGroup, setPadHoverGroup] = useState<string | null>(null)
  const [padPointer, setPadPointer] = useState<{
    x: number
    y: number
  } | null>(null)
  const [gamepadBlink, setGamepadBlink] = useState(false)
  const [gamepadConnected, setGamepadConnected] = useState(false)
  const [gamepadHelpOpen, setGamepadHelpOpen] = useState(false)
  const [cheat, setCheat] = useState(() => readCheatPref())
  const [cheatHoverId, setCheatHoverId] = useState<string | null>(null)
  const [boardActive, setBoardActive] = useState(active)
  if (boardActive !== active) {
    setBoardActive(active)
    if (!active) {
      setPadGroup(null)
      setPadHoverGroup(null)
      setPadPointer(null)
      setGamepadBlink(false)
      setGamepadConnected(false)
      setGamepadHelpOpen(false)
    }
  }
  const [panning, setPanning] = useState(false)
  const [panStick, setPanStick] = useState<ThumbStickView | null>(null)
  const [cruiseStick, setCruiseStick] = useState<ThumbStickView | null>(null)
  const [handover, setHandover] = useState<HandoverView | null>(null)
  const [boardLocked, setBoardLocked] = useState(false)
  const [celebrating, setCelebrating] = useState(false)
  const boardLockedRef = useRef(false)
  const untangleLockedRef = useRef(false)
  const fixedGroupRef = useRef<string | null>(null)
  // Pointer handlers read the ref; keep it in sync on the same render as the flag.
  // eslint-disable-next-line react-hooks/refs -- lock must apply before the next pointer event
  untangleLockedRef.current = untangleAnimating
  // eslint-disable-next-line react-hooks/refs -- lock must apply before the next pointer event
  fixedGroupRef.current = fixedGroup
  const winHandledRef = useRef(false)
  const winCameraFrameRef = useRef(0)
  const winHideTimerRef = useRef(0)
  const offsetsRef = useRef(new Map<string, SlideOffset>())
  const slideFrameRef = useRef(0)
  const [offsets, setOffsets] = useState<ReadonlyMap<string, SlideOffset>>(
    () => new Map(),
  )
  const publishPointerRef = useRef<(x: number, y: number) => void>(() => {})
  const dragRef = useRef<Drag | null>(null)
  const mouseRef = useRef<{ x: number; y: number } | null>(null)
  const clearMouse = useCallback(() => {
    mouseRef.current = null
  }, [])
  const turnKeyRef = useRef<(turns: number) => void>(() => {})
  const padGroupRef = useRef<string | null>(null)
  const padHoverRef = useRef<string | null>(null)
  const padHoverIdRef = useRef<string | null>(null)
  const padPointerRef = useRef<{ x: number; y: number } | null>(null)
  const selectionRef = useRef<string | null>(null)
  const interestRef = useRef({ x: 0, y: 0 })
  const blinkRef = useRef(false)
  const connectedRef = useRef(false)
  const helpOpenRef = useRef(false)
  const padClockRef = useRef({
    last: 0,
    l1: false,
    r1: false,
    triangle: false,
    circle: false,
    square: false,
    up: false,
    down: false,
    leftPad: false,
    rightPad: false,
    idle: 0,
    showUntil: 0,
    latched: false,
  })
  const commitViewRef = useRef<(camera: PuzzleTableBoard['view']) => void>(
    () => {},
  )
  const gamepadTickRef = useRef<(now: number) => void>(() => {})
  const panRef = useRef<Pan | null>(null)
  const pinchActiveRef = useRef(false)
  const finishDragRef = useRef<(commit: boolean) => void>(() => {})
  const cruiseRef = useRef<ActiveCruise | null>(null)
  const cruiseFrameRef = useRef(0)
  const cruiseTickRef = useRef<(now: number) => void>(() => {})
  const stickFrameRef = useRef(0)
  const stickTickRef = useRef<(now: number) => void>(() => {})
  const handoverTimerRef = useRef(0)
  const handoverRef = useRef<HandoverView | null>(null)
  const cruiseStickRef = useRef<ThumbStickView | null>(null)
  const activeSeen = useRef(active)
  // eslint-disable-next-line react-hooks/refs -- edge-detect when parent `active` flips
  if (activeSeen.current !== active) {
    // eslint-disable-next-line react-hooks/refs
    activeSeen.current = active
    if (!active) {
      // Sync reset when the board deactivates (matches legacy PuzzleBoard behavior).
      /* eslint-disable react-hooks/refs -- ref and state cleanup on `active` edge */
      panRef.current = null
      cruiseStickRef.current = null
      handoverRef.current = null
      const drag = dragRef.current
      if (drag) drag.handoverSince = null
      /* eslint-enable react-hooks/refs */
      setPanning(false)
      setPanStick(null)
      setCruiseStick(null)
      setHandover(null)
    }
  }
  const {
    layout,
    area,
    viewportRef,
    placementsRef,
    viewRef,
    followRef,
    userAdjustedRef,
    setView,
    setPlacements,
  } = board
  const tableInputState = useMemo(
    (): PuzzleTableInputState => ({
      active,
      rotationEnabled,
      layout,
      area,
      viewportRef,
      placementsRef,
      viewRef,
      followRef,
      dragRef,
      mouseRef,
      turnKeyRef,
      padGroupRef,
      padHoverRef,
      padHoverIdRef,
      padPointerRef,
      selectionRef,
      interestRef,
      boardLockedRef,
      untangleLockedRef,
      fixedGroupRef,
      pinchActiveRef,
      panRef,
      userAdjustedRef,
      offsetsRef,
      slideFrameRef,
      handoverTimerRef,
      handoverRef,
      cruiseStickRef,
      stickFrameRef,
      stickTickRef,
      cruiseRef,
      cruiseFrameRef,
      cruiseTickRef,
      padClockRef,
      blinkRef,
      connectedRef,
      helpOpenRef,
      setView,
      setOffsets,
      setPlacements,
      setFrontGroup,
      setDragGroup,
      setNear,
      setPulses,
      setHandover,
      setCruiseStick,
      setPanStick,
      setPanning,
      setPadGroup,
      setPadHoverGroup,
      setPadPointer,
      setGamepadConnected,
      setGamepadBlink,
      setGamepadHelpOpen,
      onPointer,
      onDrag,
      onRotate,
      onDragEnd,
      onDragCancel,
    }),
    [
      active,
      rotationEnabled,
      layout,
      area,
      viewportRef,
      placementsRef,
      viewRef,
      followRef,
      userAdjustedRef,
      setView,
      setPlacements,
      onPointer,
      onDrag,
      onRotate,
      onDragEnd,
      onDragCancel,
    ],
  )
  const tableActions = useMemo(
    () => wirePuzzleTableInput(() => tableInputState),
    [tableInputState],
  )

  return {
    near,
    setNear,
    pulses,
    frontGroup,
    dragGroup,
    padGroup,
    setPadGroup,
    padHoverGroup,
    setPadHoverGroup,
    padPointer,
    setPadPointer,
    gamepadBlink,
    gamepadConnected,
    gamepadHelpOpen,
    setGamepadHelpOpen,
    helpOpenRef,
    cheat,
    setCheat,
    cheatHoverId,
    setCheatHoverId,
    panning,
    panStick,
    setPanStick,
    cruiseStick,
    setCruiseStick,
    handover,
    setHandover,
    boardLocked,
    setBoardLocked,
    celebrating,
    setCelebrating,
    boardLockedRef,
    winHandledRef,
    winCameraFrameRef,
    winHideTimerRef,
    offsetsRef,
    setOffsets,
    offsets,
    slideFrameRef,
    publishPointerRef,
    dragRef,
    mouseRef,
    clearMouse,
    turnKeyRef,
    padGroupRef,
    padHoverRef,
    padPointerRef,
    selectionRef,
    interestRef,
    blinkRef,
    commitViewRef,
    gamepadTickRef,
    panRef,
    pinchActiveRef,
    finishDragRef,
    cruiseRef,
    cruiseFrameRef,
    cruiseTickRef,
    stickFrameRef,
    stickTickRef,
    handoverTimerRef,
    handoverRef,
    cruiseStickRef,
    setPanning,
    setDragGroup,
    tableActions,
  }
}

export type PuzzleTableInteraction = ReturnType<
  typeof usePuzzleTableInteraction
>
