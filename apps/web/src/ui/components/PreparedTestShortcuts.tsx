import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  canOfferPreparedStart,
  isDevPreparedTestAvailable,
  readAutoCreateEnabled,
  readAutoJoinEnabled,
  readPreparedSettings,
  resolveJoinableBroadcastSessionId,
  runPreparedAutoCreate,
  runPreparedAutoJoin,
  subscribeAutoCreatedBroadcast,
  subscribePreparedTestPrefs,
} from '../../debug/preparedTest.ts'
import { otelConfigured } from '../../otel/runtime.ts'

/**
 * Dev shortcut buttons beside the OTEL debug overlay (manual start/join).
 */
export function PreparedTestShortcuts() {
  const navigate = useNavigate()
  const autoCreate = useSyncExternalStore(
    subscribePreparedTestPrefs,
    readAutoCreateEnabled,
    () => false,
  )
  const autoJoin = useSyncExternalStore(
    subscribePreparedTestPrefs,
    readAutoJoinEnabled,
    () => false,
  )
  useSyncExternalStore(
    subscribePreparedTestPrefs,
    () => readPreparedSettings()?.setup.seed ?? -1,
    () => -1,
  )
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState<'create' | 'join' | null>(null)
  const [joinableId, setJoinableId] = useState<string | null>(null)

  const refreshJoinable = useCallback(() => {
    if (!isDevPreparedTestAvailable() || !autoJoin || autoCreate) {
      setJoinableId(null)
      return
    }
    void resolveJoinableBroadcastSessionId().then((id) => {
      setJoinableId(id)
    })
  }, [autoCreate, autoJoin])

  useEffect(() => {
    const run = () => {
      void refreshJoinable()
    }
    const timer = window.setTimeout(run, 0)
    const unsubscribe = subscribeAutoCreatedBroadcast(run)
    return () => {
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [refreshJoinable])

  useEffect(() => {
    if (dismissed || !autoJoin || autoCreate) return
    const interval = window.setInterval(() => {
      void resolveJoinableBroadcastSessionId().then((id) => {
        setJoinableId(id)
      })
    }, 2000)
    return () => window.clearInterval(interval)
  }, [autoCreate, autoJoin, dismissed])

  if (import.meta.env.PROD || !otelConfigured()) return null

  const showStart = !dismissed && autoCreate && canOfferPreparedStart()
  const showJoin = !dismissed && autoJoin && !autoCreate && joinableId !== null

  if (!showStart && !showJoin) return null

  async function onStartSimilar(): Promise<void> {
    setDismissed(true)
    setBusy('create')
    try {
      const ok = await runPreparedAutoCreate(navigate)
      if (!ok) setDismissed(false)
    } finally {
      setBusy(null)
    }
  }

  async function onJoinAutoCreated(): Promise<void> {
    setDismissed(true)
    setBusy('join')
    try {
      const ok = await runPreparedAutoJoin(navigate)
      if (!ok) setDismissed(false)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="otel-debug-shortcuts">
      {showStart && (
        <button
          type="button"
          className="button otel-debug-shortcuts__btn"
          disabled={busy !== null}
          onClick={() => void onStartSimilar()}
        >
          {busy === 'create' ? 'Starting…' : 'Start similar session'}
        </button>
      )}
      {showJoin && (
        <button
          type="button"
          className="button otel-debug-shortcuts__btn"
          disabled={busy !== null}
          onClick={() => void onJoinAutoCreated()}
        >
          {busy === 'join' ? 'Joining…' : 'Join auto-created session'}
        </button>
      )}
    </div>
  )
}
