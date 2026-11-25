/** Wire values for `game.v1.WorldSyncProfile` (world package must not import network). */
const WORLD_SYNC_PROFILE_REPAIRED = 1
const WORLD_SYNC_PROFILE_RELAY = 2

/** Fields read from Welcome for sync profile selection. */
export type WorldSyncWelcome = {
  presentationDelayMs: number
  syncProfile?: number
}

/** Client bundle preference (`repaired` | `relay`). Must match server Welcome. */
export type WorldSyncProfileName = 'repaired' | 'relay'

function parseProfileName(raw: string): WorldSyncProfileName {
  const v = raw.trim().toLowerCase()
  if (v === 'relay' || v === 'raw') return 'relay'
  return 'repaired'
}

/**
 * Local preference: `VITE_WORLD_SYNC_PROFILE` / `WORLD_SYNC_PROFILE` (.env) then
 * `config.json` `world_sync_profile` (same field the Rust server reads when
 * `WORLD_SYNC_PROFILE` is unset). Saving `config.json` restarts `npm run dev`
 * automatically (Vite `define`).
 */
export function readLocalWorldSyncProfile(): WorldSyncProfileName {
  const fromEnv = import.meta.env.VITE_WORLD_SYNC_PROFILE
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') {
    return parseProfileName(fromEnv)
  }
  return 'repaired'
}

export function welcomeSyncProfile(welcome: {
  syncProfile?: number
}): WorldSyncProfileName {
  if (welcome.syncProfile === WORLD_SYNC_PROFILE_RELAY) return 'relay'
  if (welcome.syncProfile === WORLD_SYNC_PROFILE_REPAIRED) return 'repaired'
  return 'repaired'
}

export function profilesMatch(
  local: WorldSyncProfileName,
  fromWelcome: WorldSyncProfileName,
): boolean {
  return local === fromWelcome
}
