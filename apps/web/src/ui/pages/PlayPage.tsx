import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useI18n } from '../i18n/useI18n.ts'
import { peekConfirmedPlayerName } from '../../playerName.ts'
import { normalizeSessionId } from '../../play/session.ts'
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
  const [createdName] = useState(peekConfirmedPlayerName)
  return <PlaySession sessionId={sessionId} createdName={createdName} />
}
