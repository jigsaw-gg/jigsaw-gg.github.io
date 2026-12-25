import type { RefObject } from 'react'
import { DevGameSaveButton } from '../components/DevGameSaveButton.tsx'
import { TelemetryOptIn } from '../components/TelemetryOptIn.tsx'
import { localizeError } from '../i18n/errors.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { Messages } from '../i18n/types.ts'
import type { SessionPhase, SessionPlayer } from '../../play/useGameSession.ts'
import type { PuzzleSetup } from '../../play/session.ts'

function playerLabel(
  player: { id: string; name: string; self: boolean },
  masterId: string | null,
  text: Messages['player'],
): string {
  const tags: string[] = []
  if (player.self) tags.push(text.you)
  if (player.id === masterId) tags.push(text.host)
  const name = player.name.trim() || text.fallback
  if (tags.length === 0) return name
  return `${name} (${tags.join(', ')})`
}

export function PlaySessionLobby({
  source,
  players,
  masterId,
  inviteUrl,
  telegramInviteUrl,
  copied,
  onCopy,
  playRef,
  setup,
  onPlay,
  devMode,
  phase,
  sessionId,
  playerId,
  channelName,
  grid,
  channelError,
  hidden,
}: {
  source: 'cache' | 'server' | null
  players: readonly SessionPlayer[]
  masterId: string | null
  inviteUrl: string
  telegramInviteUrl: string
  copied: 'web' | 'telegram' | null
  onCopy: (kind: 'web' | 'telegram') => void
  playRef: RefObject<HTMLButtonElement | null>
  setup: PuzzleSetup | null
  onPlay: () => void
  devMode: boolean
  phase: SessionPhase
  sessionId: string
  playerId: string
  channelName: string
  grid: { cols: number; rows: number } | null
  channelError: string | null
  hidden: boolean
}) {
  const { messages } = useI18n()
  const text = messages.play
  const others = players.filter((player) => !player.self)
  return (
    <main className="page page--wide" hidden={hidden}>
      <h1>{text.sessionTitle}</h1>
      <p className="lede">
        {source === 'server'
          ? text.sourceServer
          : source === 'cache'
            ? text.sourceLocal
            : text.sourceWaiting}
      </p>
      <section className="players-block" aria-label={text.players}>
        <h2>{text.players}</h2>
        <ul className="players">
          {players.map((player) => (
            <li key={player.id}>
              {playerLabel(player, masterId, messages.player)}
            </li>
          ))}
        </ul>
        <p className="muted">{text.persistence}</p>
        {others.length === 0 && <p className="muted">{text.waitingOthers}</p>}
      </section>
      <section className="invite">
        <label className="field">
          <span>{text.invite}</span>
          <input
            readOnly
            value={inviteUrl}
            onFocus={(event) => event.target.select()}
          />
        </label>
        <button type="button" className="button" onClick={() => onCopy('web')}>
          {copied === 'web' ? text.copied : text.copyInvite}
        </button>
        <label className="field">
          <span>{text.inviteTelegram}</span>
          <input
            readOnly
            value={telegramInviteUrl}
            onFocus={(event) => event.target.select()}
          />
        </label>
        <button
          type="button"
          className="button"
          onClick={() => onCopy('telegram')}
        >
          {copied === 'telegram' ? text.copied : text.copyInviteTelegram}
        </button>
        <button
          ref={playRef}
          type="button"
          className="button button--primary"
          disabled={!setup}
          onClick={onPlay}
        >
          {text.play}
        </button>
        {devMode && phase === 'live' ? (
          <DevGameSaveButton gameId={sessionId} playerId={playerId} />
        ) : null}
        <TelemetryOptIn />
      </section>
      <dl className="facts">
        <div>
          <dt>{text.channel}</dt>
          <dd>
            <code>{channelName}</code>
          </dd>
        </div>
        <div>
          <dt>{text.channelStatus}</dt>
          <dd>
            {phase === 'live'
              ? text.joined
              : phase === 'expired'
                ? text.expired
                : phase === 'error'
                  ? text.failed
                  : text.joining}
          </dd>
        </div>
        {setup && (
          <>
            <div>
              <dt>{text.image}</dt>
              <dd>
                {setup.imageWidth} × {setup.imageHeight}
              </dd>
            </div>
            <div>
              <dt>{text.pieces}</dt>
              <dd>
                {grid ? grid.cols * grid.rows : setup.pieceCount}
                {grid ? ` · ${grid.cols} × ${grid.rows}` : ''}
              </dd>
            </div>
            <div>
              <dt>{text.seed}</dt>
              <dd>{setup.seed}</dd>
            </div>
            <div>
              <dt>{text.rotation}</dt>
              <dd>
                {setup.rotationEnabled ? text.rotationOn : text.rotationOff}
              </dd>
            </div>
          </>
        )}
      </dl>
      {setup?.rotationEnabled && (
        <p className="muted play-rotation-hint">{text.rotationHint}</p>
      )}
      {channelError && (
        <p className="banner banner--error" role="alert">
          {localizeError(channelError, messages.errors)}
        </p>
      )}
      {!setup && phase !== 'error' && phase !== 'expired' && (
        <p className="muted" role="status">
          {text.asking}
        </p>
      )}
      {phase === 'expired' && (
        <p className="banner banner--error" role="alert">
          {text.expiredLede}
        </p>
      )}
    </main>
  )
}
