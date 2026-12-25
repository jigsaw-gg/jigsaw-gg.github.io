import type { PuzzleSetup } from '../core/puzzleSetup.ts'
import {
  DEFAULT_IMAGE_URL,
  DEFAULT_PIECE_COUNT,
  normalizeSessionId,
  readSession,
} from '../play/session.ts'
import { otelConfigured } from '../otel/runtime.ts'
import { normalizePlayerName, readPlayerName } from '../playerName.ts'

const AUTO_CREATE_KEY = 'jigsaw.dev.prepared.autoCreate'
const AUTO_JOIN_KEY = 'jigsaw.dev.prepared.autoJoin'
const SETTINGS_KEY = 'jigsaw.dev.prepared.settings'
const AUTO_JOIN_NAME_KEY = 'jigsaw.dev.prepared.autoJoinName'
const SKIP_LOBBY_KEY = 'jigsaw.dev.prepared.skipLobby'

export type PreparedSessionSettings = {
  playerName: string
  setup: PuzzleSetup
}

const prefListeners = new Set<() => void>()

function emitPrefs(): void {
  for (const listener of prefListeners) listener()
}

export function isDevPreparedTestAvailable(): boolean {
  return import.meta.env.DEV && otelConfigured()
}

/** Dev shortcut: open the board on PlaySession instead of the lobby chrome. */
export function rememberPreparedSkipLobby(sessionId: string): void {
  if (!isDevPreparedTestAvailable()) return
  try {
    window.sessionStorage.setItem(SKIP_LOBBY_KEY, sessionId)
  } catch {
    // ignore
  }
}

export function peekPreparedSkipLobby(sessionId: string): boolean {
  if (!isDevPreparedTestAvailable()) return false
  try {
    return window.sessionStorage.getItem(SKIP_LOBBY_KEY) === sessionId
  } catch {
    return false
  }
}

export function clearPreparedSkipLobby(): void {
  try {
    window.sessionStorage.removeItem(SKIP_LOBBY_KEY)
  } catch {
    // ignore
  }
}

function readTabCheckbox(key: string): boolean {
  try {
    if (window.sessionStorage.getItem(key) === '1') return true
    const legacy = window.localStorage.getItem(key)
    if (legacy === '1') {
      window.sessionStorage.setItem(key, '1')
      window.localStorage.removeItem(key)
      return true
    }
    return false
  } catch {
    return false
  }
}

function writeTabCheckbox(key: string, enabled: boolean): void {
  try {
    if (enabled) {
      window.sessionStorage.setItem(key, '1')
    } else {
      window.sessionStorage.removeItem(key)
    }
    window.localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

export function readAutoCreateEnabled(): boolean {
  if (!isDevPreparedTestAvailable()) return false
  return readTabCheckbox(AUTO_CREATE_KEY)
}

export function writeAutoCreateEnabled(enabled: boolean): void {
  if (!isDevPreparedTestAvailable()) return
  writeTabCheckbox(AUTO_CREATE_KEY, enabled)
  if (enabled) capturePreparedSettingsSnapshot()
  emitPrefs()
}

export function readAutoJoinEnabled(): boolean {
  if (!isDevPreparedTestAvailable()) return false
  return readTabCheckbox(AUTO_JOIN_KEY)
}

export function writeAutoJoinEnabled(enabled: boolean): void {
  if (!isDevPreparedTestAvailable()) return
  writeTabCheckbox(AUTO_JOIN_KEY, enabled)
  if (enabled) rememberAutoJoinTabPlayerName()
  emitPrefs()
}

export function subscribePreparedTestPrefs(listener: () => void): () => void {
  prefListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === SETTINGS_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    prefListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function parsePreparedSettings(
  data: unknown,
): PreparedSessionSettings | null {
  if (typeof data !== 'object' || data === null) return null
  const value = data as Partial<PreparedSessionSettings>
  if (typeof value.playerName !== 'string') return null
  const name = normalizePlayerName(value.playerName)
  if (!name) return null
  const setup = value.setup
  if (typeof setup !== 'object' || setup === null) return null
  const imageUrl =
    typeof setup.imageUrl === 'string' ? setup.imageUrl.trim() : ''
  const imageWidth = setup.imageWidth
  const imageHeight = setup.imageHeight
  const pieceCount = setup.pieceCount
  const seed = setup.seed
  if (!imageUrl) return null
  if (
    typeof pieceCount !== 'number' ||
    !Number.isInteger(pieceCount) ||
    pieceCount < 1
  ) {
    return null
  }
  if (typeof seed !== 'number' || !Number.isFinite(seed)) return null
  const widthOk =
    typeof imageWidth === 'number' &&
    Number.isFinite(imageWidth) &&
    imageWidth > 0
  const heightOk =
    typeof imageHeight === 'number' &&
    Number.isFinite(imageHeight) &&
    imageHeight > 0
  if (!widthOk || !heightOk) return null
  return {
    playerName: name,
    setup: {
      imageUrl,
      imageWidth,
      imageHeight,
      pieceCount,
      seed: seed >>> 0,
      rotationEnabled: setup.rotationEnabled === true,
    },
  }
}

export function readPreparedSettings(): PreparedSessionSettings | null {
  if (!isDevPreparedTestAvailable()) return null
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY)
    if (!raw) return null
    return parsePreparedSettings(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

export function writePreparedSettings(settings: PreparedSessionSettings): void {
  if (!isDevPreparedTestAvailable()) return
  const name = normalizePlayerName(settings.playerName)
  if (!name) return
  try {
    window.localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ playerName: name, setup: settings.setup }),
    )
    emitPrefs()
  } catch {
    // ignore
  }
}

/** Snapshot play URL cache or keep existing prepared row when enabling auto-create. */
export function capturePreparedSettingsSnapshot(): void {
  if (!isDevPreparedTestAvailable()) return
  const existing = readPreparedSettings()
  const fromUrl = readSetupFromPlayUrl()
  const playerName =
    normalizePlayerName(readPlayerName()) ??
    fromUrl?.playerName ??
    existing?.playerName
  const setup = fromUrl?.setup ?? existing?.setup
  if (playerName && setup) {
    writePreparedSettings({ playerName, setup })
    return
  }
  if (existing) return
  const fallbackName = playerName ?? 'Tester'
  writePreparedSettings({
    playerName: fallbackName,
    setup: {
      imageUrl: DEFAULT_IMAGE_URL,
      imageWidth: 1920,
      imageHeight: 1080,
      pieceCount: DEFAULT_PIECE_COUNT,
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      rotationEnabled: false,
    },
  })
}

function readSetupFromPlayUrl(): PreparedSessionSettings | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const id = normalizeSessionId(params.get('id') ?? '')
    if (!id || !window.location.pathname.startsWith('/play')) return null
    const setup = readSession(id)
    if (!setup) return null
    const playerName = normalizePlayerName(readPlayerName())
    if (!playerName) return null
    return { playerName, setup }
  } catch {
    return null
  }
}

export function rememberAutoJoinTabPlayerName(): void {
  const name = normalizePlayerName(readPlayerName())
  if (!name) return
  try {
    window.sessionStorage.setItem(AUTO_JOIN_NAME_KEY, name)
  } catch {
    // ignore
  }
}

export function readAutoJoinTabPlayerName(): string | null {
  try {
    const raw = window.sessionStorage.getItem(AUTO_JOIN_NAME_KEY)
    if (!raw) return null
    return normalizePlayerName(raw)
  } catch {
    return null
  }
}
