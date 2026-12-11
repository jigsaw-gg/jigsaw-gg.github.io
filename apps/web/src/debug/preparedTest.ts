import type { PuzzleSetup } from '../core/puzzleSetup.ts'
import {
  createSessionId,
  DEFAULT_IMAGE_URL,
  DEFAULT_PIECE_COUNT,
  normalizeSessionId,
  playInvitePath,
  readSession,
  writeSession,
} from '../play/session.ts'
import { isWebTransportEnabled } from '../core/transportPrefs.ts'
import { createGame, getGame, joinGame } from '../play/lobby.ts'
import { otelConfigured } from '../otel/runtime.ts'
import {
  normalizePlayerName,
  issueFreshPlayerId,
  readPlayerId,
  readPlayerName,
  rememberConfirmedPlayerName,
  writePlayerName,
} from '../playerName.ts'

const AUTO_CREATE_KEY = 'jigsaw.dev.prepared.autoCreate'
const AUTO_JOIN_KEY = 'jigsaw.dev.prepared.autoJoin'
const SETTINGS_KEY = 'jigsaw.dev.prepared.settings'
const BROADCAST_KEY = 'jigsaw.dev.autoCreated.latest'

const AUTO_JOIN_NAME_KEY = 'jigsaw.dev.prepared.autoJoinName'
const LAST_JOINED_KEY = 'jigsaw.dev.prepared.lastJoined'
const AUTO_CREATE_IN_PROGRESS_KEY = 'jigsaw.dev.prepared.autoCreateInProgress'
const SKIP_LOBBY_KEY = 'jigsaw.dev.prepared.skipLobby'

export type PreparedSessionSettings = {
  playerName: string
  setup: PuzzleSetup
}

export type AutoCreatedBroadcast = {
  sessionId: string
  createdAtMs: number
}

const prefListeners = new Set<() => void>()
const broadcastListeners = new Set<() => void>()

function emitPrefs(): void {
  for (const listener of prefListeners) listener()
}

function emitBroadcast(): void {
  for (const listener of broadcastListeners) listener()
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

function loadImageSize(
  url: string,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight })
      } else {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
}

async function resolveSetupDimensions(
  setup: PuzzleSetup,
): Promise<PuzzleSetup | null> {
  if (setup.imageWidth > 0 && setup.imageHeight > 0) return setup
  const size = await loadImageSize(setup.imageUrl)
  if (!size) return null
  return { ...setup, imageWidth: size.width, imageHeight: size.height }
}

export function publishAutoCreatedSession(
  broadcast: AutoCreatedBroadcast,
): void {
  if (!isDevPreparedTestAvailable()) return
  try {
    window.localStorage.setItem(BROADCAST_KEY, JSON.stringify(broadcast))
    emitBroadcast()
  } catch {
    // ignore
  }
}

export function readAutoCreatedBroadcast(): AutoCreatedBroadcast | null {
  if (!isDevPreparedTestAvailable()) return null
  try {
    const raw = window.localStorage.getItem(BROADCAST_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AutoCreatedBroadcast>
    if (
      typeof parsed.sessionId !== 'string' ||
      parsed.sessionId.trim() === ''
    ) {
      return null
    }
    if (
      typeof parsed.createdAtMs !== 'number' ||
      !Number.isFinite(parsed.createdAtMs)
    ) {
      return null
    }
    return { sessionId: parsed.sessionId, createdAtMs: parsed.createdAtMs }
  } catch {
    return null
  }
}

export function subscribeAutoCreatedBroadcast(
  listener: () => void,
): () => void {
  broadcastListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === BROADCAST_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    broadcastListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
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

export function readLastAutoJoinedSession(): string | null {
  try {
    const raw = window.sessionStorage.getItem(LAST_JOINED_KEY)
    if (!raw) return null
    return normalizeSessionId(raw)
  } catch {
    return null
  }
}

export function writeLastAutoJoinedSession(sessionId: string): void {
  try {
    window.sessionStorage.setItem(LAST_JOINED_KEY, sessionId)
  } catch {
    // ignore
  }
}

function tryBeginAutoCreate(): boolean {
  try {
    if (window.sessionStorage.getItem(AUTO_CREATE_IN_PROGRESS_KEY) === '1') {
      return false
    }
    window.sessionStorage.setItem(AUTO_CREATE_IN_PROGRESS_KEY, '1')
    return true
  } catch {
    return false
  }
}

function finishAutoCreate(): void {
  try {
    window.sessionStorage.removeItem(AUTO_CREATE_IN_PROGRESS_KEY)
  } catch {
    // ignore
  }
}

export function canOfferPreparedStart(): boolean {
  if (!isDevPreparedTestAvailable() || !readAutoCreateEnabled()) {
    return false
  }
  return readPreparedSettings() !== null
}

export async function resolveJoinableBroadcastSessionId(): Promise<
  string | null
> {
  if (!isDevPreparedTestAvailable() || !readAutoJoinEnabled()) {
    return null
  }
  if (readAutoCreateEnabled()) return null

  const broadcast = readAutoCreatedBroadcast()
  if (!broadcast) return null

  const onSession = currentPlaySessionIdFromLocation()
  if (onSession === broadcast.sessionId) return null

  try {
    const game = await getGame(broadcast.sessionId)
    if (!game || game.expired) return null
    return broadcast.sessionId
  } catch {
    return null
  }
}

/** Navigate to the latest broadcast session when the lobby still has it. */
export async function runPreparedAutoJoin(
  navigate: PreparedNavigate,
): Promise<boolean> {
  if (!isDevPreparedTestAvailable() || !readAutoJoinEnabled()) {
    return false
  }
  if (readAutoCreateEnabled()) return false

  const sessionId = await resolveJoinableBroadcastSessionId()
  if (!sessionId) return false

  const name =
    readAutoJoinTabPlayerName() ?? normalizePlayerName(readPlayerName())
  if (!name) return false

  const playerId = issueFreshPlayerId()
  writePlayerName(name)
  rememberConfirmedPlayerName(name)

  try {
    const result = await joinGame({
      gameId: sessionId,
      playerId,
      displayName: name,
      preferredTransport: isWebTransportEnabled() ? 3 : 2,
    })
    writeSession(sessionId, result.setup)
    writeLastAutoJoinedSession(sessionId)
    rememberPreparedSkipLobby(sessionId)
    navigate(playInvitePath(sessionId), { replace: true })
    return true
  } catch (err) {
    console.warn('[prepared-test] auto-join failed', err)
    return false
  }
}

export type PreparedNavigate = (
  path: string,
  options?: { replace?: boolean },
) => void

/** Create and navigate to a new session from prepared settings (Vite reload path). */
export async function runPreparedAutoCreate(
  navigate: PreparedNavigate,
): Promise<boolean> {
  if (!isDevPreparedTestAvailable() || !readAutoCreateEnabled()) {
    return false
  }
  if (!tryBeginAutoCreate()) return false

  const prepared = readPreparedSettings()
  if (!prepared) {
    console.warn('[prepared-test] auto-create enabled but no saved settings')
    finishAutoCreate()
    return false
  }

  const setup = await resolveSetupDimensions(prepared.setup)
  if (!setup) {
    console.warn('[prepared-test] could not resolve image size for auto-create')
    finishAutoCreate()
    return false
  }

  const sessionId = createSessionId()
  const name = normalizePlayerName(prepared.playerName)
  if (!name) {
    finishAutoCreate()
    return false
  }

  const playerId = readPlayerId()
  writePlayerName(name)
  rememberConfirmedPlayerName(name)
  writePreparedSettings({ playerName: name, setup })

  try {
    await createGame({
      gameId: sessionId,
      creatorPlayerId: playerId,
      creatorDisplayName: name,
      setup,
    })
    await joinGame({
      gameId: sessionId,
      playerId,
      displayName: name,
      preferredTransport: isWebTransportEnabled() ? 3 : 2,
    })
    writeSession(sessionId, setup)
    publishAutoCreatedSession({
      sessionId,
      createdAtMs: Date.now(),
    })
    rememberPreparedSkipLobby(sessionId)
    navigate(playInvitePath(sessionId), { replace: true })
    finishAutoCreate()
    return true
  } catch (err) {
    console.warn('[prepared-test] auto-create failed', err)
    finishAutoCreate()
    return false
  }
}

export function currentPlaySessionIdFromLocation(): string | null {
  try {
    if (!window.location.pathname.startsWith('/play')) return null
    return normalizeSessionId(
      new URLSearchParams(window.location.search).get('id') ?? '',
    )
  } catch {
    return null
  }
}
