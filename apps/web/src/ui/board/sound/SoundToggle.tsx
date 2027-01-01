import { MiniButtonTooltip } from '../../components/MiniButtonTooltip.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { unlockConnectSound } from './connectSound.ts'
import { unlockAllFinishSounds } from './finishSound.ts'

export function SoundToggle({
  enabled,
  onToggle,
}: {
  enabled: boolean
  onToggle: () => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  const label = enabled ? text.soundMute : text.soundUnmute
  return (
    <div
      className="play-sound"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <MiniButtonTooltip label={label} align="end">
        <button
          type="button"
          className="play-sound__button"
          aria-label={label}
          aria-pressed={enabled}
          onClick={() => {
            unlockConnectSound()
            unlockAllFinishSounds()
            onToggle()
          }}
        >
          {enabled ? <SoundOnIcon /> : <SoundOffIcon />}
        </button>
      </MiniButtonTooltip>
    </div>
  )
}

function SoundOnIcon() {
  return (
    <svg
      className="play-sound__icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M4 9.5v5h3.2L12 18.8V5.2L7.2 9.5H4zm11.1.2a3.2 3.2 0 0 1 0 4.6l-1.1-1.1a1.7 1.7 0 0 0 0-2.4l1.1-1.1zm2.5-2.5a6.7 6.7 0 0 1 0 9.6l-1.1-1.1a5.2 5.2 0 0 0 0-7.4l1.1-1.1z"
      />
    </svg>
  )
}

function SoundOffIcon() {
  return (
    <svg
      className="play-sound__icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M4 9.5v5h3.2L12 18.8V5.2L7.2 9.5H4zm12.1.3 1.4-1.4 1.1 1.1-1.4 1.4 1.4 1.4-1.1 1.1-1.4-1.4-1.4 1.4-1.1-1.1 1.4-1.4-1.4-1.4 1.1-1.1 1.4 1.4z"
      />
    </svg>
  )
}
