import type { PuzzleModel } from '../../../jigsaw/index.ts'
import type { HoldView } from '../../../play/holds.ts'
import type { RemoteCursor } from '../../../play/useGameWorld.ts'
import { HoldBadges } from '../holds/HoldBadges.tsx'
import {
  nearIncludes,
  type NearPair,
  type Placement,
} from '../../../world/placement/index.ts'
import type { WireTraceTrack } from '../../../world/wireTraceBuffer.ts'
import { CheatNeighborArrows } from './CheatNeighborArrows.tsx'
import { PadGroupHighlight } from './PadGroupHighlight.tsx'
import { PieceCanvas } from './PieceCanvas.tsx'
import { RemotePointer } from './RemotePointer.tsx'
import { WireTrackOverlay } from './WireTrackOverlay.tsx'
import type { PieceShape } from './cheatNeighbors.ts'
import type { TableFieldStyle } from '../tableBackground/tableBackgroundPref.ts'
import type { AdaptiveBackgroundState } from '../tableBackground/useAdaptiveBackground.ts'
import { AdaptiveAuraCanvas } from './AdaptiveAuraCanvas.tsx'
import type { SlideOffset } from './puzzleTableShared.ts'
import { paintPlacements, type TurnVisual } from './puzzleTableTurnAnim.ts'
import type { PuzzleTableBoard } from './usePuzzleTableBoard.ts'

export function PuzzleTableWorld({
  model,
  image,
  layout,
  view,
  area,
  placements,
  offsets,
  turnVisuals,
  near,
  pulses,
  frontGroup,
  raisedGroups,
  dragGroup,
  fixedGroup,
  padGroup,
  padHoverGroup,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  devMode,
  showWireTracks,
  wireTracks,
  cheat,
  cheatHoverId,
  cheatShapes,
  cursors,
  holds,
  players,
  fieldStyle,
  adaptive,
}: {
  model: PuzzleModel
  image: HTMLImageElement | null
  layout: PuzzleTableBoard['layout']
  view: PuzzleTableBoard['view']
  area: PuzzleTableBoard['area']
  placements: Placement[]
  offsets: ReadonlyMap<string, SlideOffset>
  turnVisuals: ReadonlyMap<string, TurnVisual>
  near: NearPair | null
  pulses: ReadonlyMap<string, number>
  frontGroup: string | null
  raisedGroups: readonly string[]
  dragGroup: string | null
  fixedGroup: string | null
  padGroup: string | null
  padHoverGroup: string | null
  onPointerDown: (
    event: React.PointerEvent<HTMLCanvasElement>,
    id: string,
  ) => void
  onPointerMove: (event: React.PointerEvent<HTMLCanvasElement>) => void
  onPointerUp: (event: React.PointerEvent<HTMLCanvasElement>) => void
  devMode: boolean
  showWireTracks?: boolean
  wireTracks?: readonly WireTraceTrack[]
  cheat: boolean
  cheatHoverId: string | null
  cheatShapes: ReadonlyMap<string, PieceShape>
  cursors: readonly RemoteCursor[]
  holds: readonly HoldView[]
  players: readonly { id: string; name: string; self: boolean }[]
  fieldStyle?: TableFieldStyle
  adaptive: AdaptiveBackgroundState
}) {
  const painted = paintPlacements(placements, turnVisuals)
  return (
    <div
      className="play-world"
      style={{
        width: layout.playW,
        height: layout.playH,
        transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
      }}
    >
      <div
        className="play-limit"
        aria-hidden="true"
        style={{
          left: area.minX - (area.maxX - area.minX),
          top: area.minY - (area.maxY - area.minY),
          width: (area.maxX - area.minX) * 3,
          height: (area.maxY - area.minY) * 3,
        }}
      />
      <div
        className="play-field"
        aria-hidden="true"
        style={{
          left: area.minX,
          top: area.minY,
          width: area.maxX - area.minX,
          height: area.maxY - area.minY,
          ...fieldStyle,
        }}
      />
      <AdaptiveAuraCanvas
        adaptive={adaptive}
        placements={painted}
        offsets={offsets}
        frame={area}
      />
      {model.pieces.map((piece) => {
        const placement = painted.find(
          (item) => item.col === piece.col && item.row === piece.row,
        )
        if (!placement) return null
        const slide = offsets.get(placement.id)
        return (
          <PieceCanvas
            key={placement.id}
            image={image}
            piece={piece}
            placement={placement}
            layout={layout}
            near={nearIncludes(near, placement.id)}
            pulse={pulses.get(placement.id) ?? 0}
            offsetX={slide?.x ?? 0}
            offsetY={slide?.y ?? 0}
            raised={
              placement.group !== fixedGroup &&
              (placement.group === frontGroup ||
                raisedGroups.includes(placement.group))
            }
            dragging={placement.group === dragGroup}
            behind={placement.group === fixedGroup}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          />
        )
      })}
      {padGroup ? (
        <PadGroupHighlight
          placements={painted}
          group={padGroup}
          cellW={layout.cellW}
          cellH={layout.cellH}
          pad={layout.pad}
          mode="selected"
        />
      ) : null}
      {padHoverGroup && padHoverGroup !== padGroup ? (
        <PadGroupHighlight
          placements={painted}
          group={padHoverGroup}
          cellW={layout.cellW}
          cellH={layout.cellH}
          pad={layout.pad}
          mode="hover"
        />
      ) : null}
      {devMode && showWireTracks && wireTracks ? (
        <WireTrackOverlay
          tracks={wireTracks}
          playW={layout.playW}
          playH={layout.playH}
          zoom={view.zoom}
        />
      ) : null}
      {devMode && cheat && cheatHoverId ? (
        <CheatNeighborArrows
          hoverId={cheatHoverId}
          placements={painted}
          offsets={offsets}
          shapes={cheatShapes}
          cellW={layout.cellW}
          cellH={layout.cellH}
          playW={layout.playW}
          playH={layout.playH}
        />
      ) : null}
      <HoldBadges
        holds={holds}
        placements={painted}
        players={players}
        cols={model.cols}
        zoom={view.zoom}
      />
      {cursors.map((cursor) => (
        <RemotePointer key={cursor.id} cursor={cursor} zoom={view.zoom} />
      ))}
    </div>
  )
}
