/** Shared puzzle setup used by lobby HTTP, cut, and session cache. */

export const MIN_PIECE_COUNT = 1
export const MAX_PIECE_COUNT = 1000
export const PIECE_COUNT_SLIDER_MIN = 10
export const PIECE_COUNT_SLIDER_MAX = 300

export interface PuzzleSetup {
  imageUrl: string
  imageWidth: number
  imageHeight: number
  pieceCount: number
  seed: number
  /** Pieces start turned and players may rotate them in quarter turns. */
  rotationEnabled: boolean
}
