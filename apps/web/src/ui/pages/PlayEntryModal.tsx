import { PlayerNameField } from '../components/PlayerNameField.tsx'
import { TelemetryOptIn } from '../components/TelemetryOptIn.tsx'
import { useI18n } from '../i18n/useI18n.ts'
import { normalizePlayerName } from '../../playerName.ts'
import { useTelegramMainButton } from '../../telegram/useTelegramMainButton.ts'

export function PlayShareModal({
  inviteUrl,
  telegramInviteUrl,
  copied,
  onCopy,
  onClose,
}: {
  inviteUrl: string
  telegramInviteUrl: string
  copied: 'web' | 'telegram' | null
  onCopy: (kind: 'web' | 'telegram') => void
  onClose: () => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  useTelegramMainButton({
    text: text.shareClose,
    visible: true,
    enabled: true,
    onClick: onClose,
  })
  return (
    <div
      className="play-entry"
      role="dialog"
      aria-modal="true"
      aria-labelledby="play-share-title"
    >
      <div className="play-entry__panel">
        <h2 id="play-share-title">{text.shareTitle}</h2>
        <p className="lede">{text.shareLede}</p>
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
        <TelemetryOptIn />
        <button
          type="button"
          className="button button--primary"
          onClick={onClose}
        >
          {text.shareClose}
        </button>
      </div>
    </div>
  )
}

export function PlayJoinModal({
  playerName,
  setPlayerName,
  joining,
  error,
  onJoin,
}: {
  playerName: string
  setPlayerName: (name: string) => void
  joining: boolean
  error: string | null
  onJoin: (name: string) => void
}) {
  const { messages } = useI18n()
  const name = normalizePlayerName(playerName)
  function submit() {
    if (!name || joining) return
    onJoin(name)
  }
  useTelegramMainButton({
    text: messages.play.join,
    visible: true,
    enabled: name !== null && !joining,
    onClick: submit,
  })
  return (
    <div
      className="play-entry"
      role="dialog"
      aria-modal="true"
      aria-labelledby="play-join-title"
    >
      <form
        className="play-entry__panel"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <h2 id="play-join-title">{messages.play.joinTitle}</h2>
        <p className="lede">{messages.play.joinLede}</p>
        <PlayerNameField
          value={playerName}
          onChange={setPlayerName}
          autoFocus
        />
        <TelemetryOptIn />
        {error ? (
          <p className="banner banner--error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          className="button button--primary"
          disabled={name === null || joining}
        >
          {messages.play.join}
        </button>
      </form>
    </div>
  )
}
