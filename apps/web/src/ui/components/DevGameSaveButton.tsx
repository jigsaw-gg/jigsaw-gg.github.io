import { useState } from 'react'
import { downloadTextFile } from '../../debug/gameSave.ts'
import { GameHttpError, saveGame } from '../../play/lobby.ts'

/** Dev-only. Asks the server for the resting board and downloads that JSON. */
export function DevGameSaveButton({
  gameId,
  playerId,
  className,
}: {
  gameId: string
  playerId: string
  className?: string
}) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setNote(null)
    try {
      const result = await saveGame({ gameId, playerId })
      downloadTextFile(result.filename, result.saveJson)
      setNote('Saved')
    } catch (err) {
      const message =
        err instanceof GameHttpError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Save failed'
      setNote(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className={className ?? 'dev-save'}>
      <button
        type="button"
        className="button"
        disabled={busy}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => {
          void save()
        }}
      >
        {busy ? 'Saving…' : 'Save game'}
      </button>
      {note ? <span className="dev-save__note">{note}</span> : null}
    </span>
  )
}
