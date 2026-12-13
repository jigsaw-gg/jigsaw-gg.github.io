import type { PuzzleSetup } from '../core/puzzleSetup.ts'
import { isWebTransportEnabled } from '../core/transportPrefs.ts'
import { createGame, getGame, joinGame } from '../play/lobby.ts'
import { readVisualScenario } from './visualScenario.ts'
import {
  createSessionId,
  normalizeSessionId,
  playInvitePath,
  writeSession,
} from '../play/session.ts'
import {
  issueFreshPlayerId,
  normalizePlayerName,
  readPlayerId,
  readPlayerName,
  rememberConfirmedPlayerName,
  writePlayerName,
} from '../playerName.ts'
import {
  isDevPreparedTestAvailable,
  readAutoCreateEnabled,
  readAutoJoinEnabled,
  readAutoJoinTabPlayerName,
  readPreparedSettings,
  rememberPreparedSkipLobby,
  writePreparedSettings,
} from './preparedSettings.ts'

export type { PreparedSessionSettings } from './preparedSettings.ts'
export {
  capturePreparedSettingsSnapshot,
  clearPreparedSkipLobby,
  isDevPreparedTestAvailable,
  parsePreparedSettings,
  peekPreparedSkipLobby,
  readAutoCreateEnabled,
  readAutoJoinEnabled,
  readAutoJoinTabPlayerName,
  readPreparedSettings,
  rememberPreparedSkipLobby,
  subscribePreparedTestPrefs,
  writeAutoCreateEnabled,
  writeAutoJoinEnabled,
  writePreparedSettings,
} from './preparedSettings.ts'

const BROADCAST_KEY = 'jigsaw.dev.autoCreated.latest'
const LAST_JOINED_KEY = 'jigsaw.dev.prepared.lastJoined'
const AUTO_CREATE_IN_PROGRESS_KEY = 'jigsaw.dev.prepared.autoCreateInProgress'

export type AutoCreatedBroadcast = {
  sessionId: string
  createdAtMs: number
}

const broadcastListeners = new Set<() => void>()

function emitBroadcast(): void {
  for (const listener of broadcastListeners) listener()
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
      visualScenario: readVisualScenario(),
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
