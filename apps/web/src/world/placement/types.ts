export interface Placement {
  id: string
  col: number
  row: number
  x: number
  y: number
  group: string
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
  /** Image-sized 16:9 clearing left empty in the center. */
  reserve: Bounds
}

export interface NearPair {
  group: string
  neighborGroup: string
}

export interface Camera {
  zoom: number
  x: number
  y: number
}

export function pieceId(col: number, row: number): string {
  return `${col}:${row}`
}
