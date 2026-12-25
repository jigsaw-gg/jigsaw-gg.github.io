import { GAME_HTTP_BASE } from '../core/config.ts'
import type { PuzzleSetup } from '../core/puzzleSetup.ts'

export class GameHttpError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'GameHttpError'
    this.status = status
    this.code = code
  }
}

export interface SetupJson {
  imageUrl: string
  imageWidth: number
  imageHeight: number
  pieceCount: number
  seed: number
  rotationEnabled?: boolean
}

export function toSetup(raw: SetupJson | undefined): PuzzleSetup {
  if (!raw || typeof raw.imageUrl !== 'string' || !raw.imageUrl.trim()) {
    throw new GameHttpError(502, 'bad_response', 'Missing puzzle setup')
  }
  return {
    imageUrl: raw.imageUrl,
    imageWidth: Number(raw.imageWidth),
    imageHeight: Number(raw.imageHeight),
    pieceCount: Number(raw.pieceCount),
    seed: Number(raw.seed) >>> 0,
    // A server without rotation drops the field: the game is not rotating.
    rotationEnabled: raw.rotationEnabled === true,
  }
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${GAME_HTTP_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      parsed = null
    }
  }
  if (!response.ok) {
    const err = parsed as { code?: string; message?: string } | null
    throw new GameHttpError(
      response.status,
      err?.code ?? 'http_error',
      err?.message ?? `HTTP ${response.status}`,
    )
  }
  return parsed as T
}
