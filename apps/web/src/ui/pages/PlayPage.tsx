import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { PlayerNameField } from '../components/PlayerNameField.tsx'
import { TelemetryOptIn } from '../components/TelemetryOptIn.tsx'
import { useI18n } from '../i18n/useI18n.ts'
import {
  clearConfirmedPlayerName,
  normalizePlayerName,
  peekConfirmedPlayerName,
  readPlayerName,
  suggestPlayerName,
  writePlayerName,
} from '../../playerName.ts'
import { normalizeSessionId } from '../../play/session.ts'
import { useTelegramMainButton } from '../../telegram/useTelegramMainButton.ts'
import { telegramSuggestedPlayerName } from '../../telegram/webApp.ts'
import { PlaySession } from './PlaySession.tsx'

export function PlayPage() {
  const { messages } = useI18n()
  const { sessionId: pathId } = useParams()
  const [search] = useSearchParams()
  const rawId = pathId ?? search.get('id') ?? ''
  const sessionId = rawId ? normalizeSessionId(rawId) : null
  if (!sessionId) {
    return (
      <main className="page">
        <h1>{messages.play.unknownTitle}</h1>
        <p className="lede">{messages.play.unknownLede}</p>
      </main>
    )
  }
  return <PlayEntry key={sessionId} sessionId={sessionId} />
}

function PlayEntry({ sessionId }: { sessionId: string }) {
  const { locale } = useI18n()
  const [routedName] = useState(peekConfirmedPlayerName)
  const [nameDraft, setNameDraft] = useState(() => {
    const preset =
      routedName || readPlayerName() || telegramSuggestedPlayerName()
    if (preset) return { locale, name: preset, suggested: false }
    return { locale, name: suggestPlayerName(locale), suggested: true }
  })
  const [confirmedName, setConfirmedName] = useState<string | null>(routedName)
  if (
    nameDraft.suggested &&
    confirmedName === null &&
    nameDraft.locale !== locale
  ) {
    setNameDraft({
      locale,
      name: telegramSuggestedPlayerName() || suggestPlayerName(locale),
      suggested: true,
    })
  }
  const playerName = nameDraft.name
  function setPlayerName(name: string) {
    setNameDraft((current) => ({
      locale,
      name,
      suggested: current.suggested && name === current.name,
    }))
  }

  useEffect(() => {
    if (!routedName) return
    // Drop the one-time skip after this page mounts. A later open asks again.
    const timer = window.setTimeout(clearConfirmedPlayerName, 0)
    return () => window.clearTimeout(timer)
  }, [routedName])

  if (!confirmedName) {
    return (
      <PlayJoinForm
        playerName={playerName}
        setPlayerName={setPlayerName}
        onConfirm={(name) => {
          writePlayerName(name)
          setPlayerName(name)
          setConfirmedName(name)
        }}
      />
    )
  }

  return <PlaySession sessionId={sessionId} playerName={confirmedName} />
}

function PlayJoinForm({
  playerName,
  setPlayerName,
  onConfirm,
}: {
  playerName: string
  setPlayerName: (name: string) => void
  onConfirm: (name: string) => void
}) {
  const { messages } = useI18n()
  const name = normalizePlayerName(playerName)
  function submit() {
    if (!name) return
    onConfirm(name)
  }
  useTelegramMainButton({
    text: messages.play.join,
    visible: true,
    enabled: name !== null,
    onClick: submit,
  })
  return (
    <main className="page">
      <h1>{messages.play.joinTitle}</h1>
      <p className="lede">{messages.play.joinLede}</p>
      <form
        className="setup"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <PlayerNameField
          value={playerName}
          onChange={setPlayerName}
          autoFocus
        />
        <TelemetryOptIn />
        <button type="submit" className="button" disabled={name === null}>
          {messages.play.join}
        </button>
      </form>
    </main>
  )
}
