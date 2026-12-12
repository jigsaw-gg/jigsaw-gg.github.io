import { useSyncExternalStore } from 'react'
import {
  isConditionalDevMode,
  isDevModeEnabled,
  subscribeDevMode,
} from '../core/devMode.ts'

/** Local dev is always on. GitHub Pages is on only after the About unlock. */
export function useDevModeEnabled(): boolean {
  return useSyncExternalStore(
    subscribeDevMode,
    isDevModeEnabled,
    () => import.meta.env.DEV,
  )
}

/** True when the About-page unlock is stored for this origin. */
export function useConditionalDevMode(): boolean {
  return useSyncExternalStore(
    subscribeDevMode,
    isConditionalDevMode,
    () => false,
  )
}
