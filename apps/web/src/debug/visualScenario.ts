import { isDevModeEnabled } from '../core/devMode.ts'

const STORAGE_KEY = 'jigsaw.dev.visualScenario'

/** Wire values for `CreateGameRequest.visual_scenario`. */
export const VISUAL_SCENARIOS = [
  { id: 0, label: 'None' },
  { id: 1, label: 'Packet loss at latest remote player move tick' },
  { id: 2, label: 'Reconstruct sin-like remote player move' },
  { id: 3, label: 'Zig-zag' },
  { id: 4, label: 'Grab with the cursor ahead of the piece' },
  { id: 5, label: 'SEZ3S reconnect storm (frozen remote)' },
  { id: 6, label: 'Sabotage WebTransport (fall back to WebSocket)' },
  { id: 7, label: 'Server silence after first piece move' },
  { id: 8, label: 'Silence, remote haul, then fresh snapshot' },
  { id: 9, label: 'Remote hold past the release deadline' },
] as const

export type VisualScenarioId = (typeof VISUAL_SCENARIOS)[number]['id']

function knownId(value: number): VisualScenarioId {
  if (
    value === 1 ||
    value === 2 ||
    value === 3 ||
    value === 4 ||
    value === 5 ||
    value === 6 ||
    value === 7 ||
    value === 8 ||
    value === 9
  )
    return value
  return 0
}

/** Scenarios that stop world ticks and should say the server is offline. */
export function visualScenarioSilencesServer(id: number): boolean {
  return id === 7 || id === 8
}

/** Scenario selected for the next CreateGame. 0 unless dev mode is on. */
export function readVisualScenario(): VisualScenarioId {
  if (!isDevModeEnabled()) return 0
  try {
    return knownId(Number(sessionStorage.getItem(STORAGE_KEY)))
  } catch {
    return 0
  }
}

export function writeVisualScenario(id: number): void {
  const known = knownId(id)
  try {
    if (known === 0) sessionStorage.removeItem(STORAGE_KEY)
    else sessionStorage.setItem(STORAGE_KEY, String(known))
  } catch {
    // ignore
  }
}
