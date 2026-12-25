export interface Placement {
  id: string
  col: number
  row: number
  x: number
  y: number
  group: string
  /**
   * Clockwise quarter turns, 0..3. The piece turns about the centre of its
   * upright cell box; x, y stay that box's top-left corner.
   */
  rotation: number
  /**
   * Player who last joined this piece into its group. Empty until a merge
   * stamps the group. A group of two or more counts its members once for
   * this player.
   */
  connectedBy?: string
}

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface ScatteredBoard {
  playW: number
  playH: number
  cellW: number
  cellH: number
  pad: number
  placements: Placement[]
  /** Empty center clearing; assembled image fits inside this box. */
  reserve: Bounds
}

export interface NearPair {
  /** Pieces whose matching edges sit inside the highlight distance. */
  pieceIds: readonly string[]
}

export function nearIncludes(near: NearPair | null, pieceId: string): boolean {
  return near !== null && near.pieceIds.includes(pieceId)
}

export interface Camera {
  zoom: number
  x: number
  y: number
}

export function pieceId(col: number, row: number): string {
  return `${col}:${row}`
}
