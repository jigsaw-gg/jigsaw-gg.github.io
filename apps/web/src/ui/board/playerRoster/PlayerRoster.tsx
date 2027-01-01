import { useEffect, useId, useRef, useState } from 'react'
import { PlayerAnimalMark } from '../../components/PlayerAnimalMark.tsx'
import { useI18n } from '../../i18n/useI18n.ts'

export function PlayerRoster({
  players,
}: {
  players: readonly {
    id: string
    name: string
    self: boolean
    connections: number
  }[]
}) {
  const { messages } = useI18n()
  const text = messages.play
  const panelId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(false)
  // Click-to-close happens while the pointer is still on the icon, and the
  // button keeps focus. Hold hover and focus closed until the pointer leaves.
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (!pinned) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setPinned(false)
      const active = document.activeElement
      if (active instanceof HTMLElement && rootRef.current?.contains(active)) {
        active.blur()
      }
    }
    const onPointer = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      setPinned(false)
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [pinned])

  return (
    <div
      ref={rootRef}
      className={
        pinned
          ? 'play-roster play-roster--open'
          : dismissed
            ? 'play-roster play-roster--dismissed'
            : 'play-roster'
      }
      onPointerDown={(event) => event.stopPropagation()}
      onPointerLeave={() => setDismissed(false)}
    >
      <button
        type="button"
        className="play-roster__button"
        aria-label={text.rosterLabel(players.length)}
        aria-expanded={pinned}
        aria-controls={panelId}
        onClick={(event) => {
          if (pinned) {
            setPinned(false)
            setDismissed(true)
            event.currentTarget.blur()
            return
          }
          setDismissed(false)
          setPinned(true)
        }}
      >
        <CapybaraIcon />
        <span className="play-roster__count">{players.length}</span>
      </button>
      <div className="play-roster__panel" id={panelId} role="region">
        <p className="play-roster__caption">{text.connectionsCaption}</p>
        <ul className="play-roster__list">
          {players.map((player) => {
            const count = player.connections
            const name = player.name.trim() || messages.player.fallback
            const label = player.self
              ? `${name} (${messages.player.you})`
              : name
            return (
              <li key={player.id} className="play-roster__row">
                <span className="play-roster__name">
                  <PlayerAnimalMark name={name} />
                  <span className="play-roster__label">{label}</span>
                </span>
                <span
                  className="play-roster__pieces"
                  aria-label={text.connections(count)}
                >
                  {count}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function CapybaraIcon() {
  return (
    <svg className="play-roster__icon" viewBox="0 0 32 32" aria-hidden="true">
      <ellipse cx="7.5" cy="10" rx="3.1" ry="3.5" fill="#8a5a32" />
      <ellipse cx="24.5" cy="10" rx="3.1" ry="3.5" fill="#8a5a32" />
      <ellipse cx="16" cy="18" rx="11" ry="9.4" fill="#c4844a" />
      <ellipse cx="16" cy="22.2" rx="6.4" ry="4.3" fill="#f0d2ae" />
      <circle cx="11.4" cy="16.4" r="1.35" fill="#2b1d12" />
      <circle cx="20.6" cy="16.4" r="1.35" fill="#2b1d12" />
      <ellipse cx="16" cy="21.3" rx="1.7" ry="1.15" fill="#6b3a22" />
      <path
        d="M13 23.6c.9.8 5.1.8 6 0"
        fill="none"
        stroke="#6b3a22"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </svg>
  )
}
