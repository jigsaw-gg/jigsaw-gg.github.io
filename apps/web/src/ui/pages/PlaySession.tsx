import { useEffect, useMemo, useRef, useState } from 'react'
import { PuzzleBoard } from '../board/puzzleTable/index.ts'
import { DevGameSaveButton } from '../components/DevGameSaveButton.tsx'
import { useI18n } from '../i18n/useI18n.ts'
import {
  event,
  SESSION_ID_ATTR,
  setPuzzleSessionId,
  setServerSessionElapsedMs,
} from '../../otel/index.ts'
import {
  clearPreparedSkipLobby,
  peekPreparedSkipLobby,
} from '../../debug/preparedTest.ts'
import {
  readWireTracksPref,
  writeWireTracksPref,
} from '../../debug/wireTracksPref.ts'
import { readPlayerId } from '../../playerName.ts'
import {
  fullscreenElement,
  isImmersive,
  setImmersive,
} from '../../fullscreen.ts'
import { chooseGrid } from '../../jigsaw/index.ts'
import { useGameSession } from '../../play/useGameSession.ts'
import { useGameWorld } from '../../play/useGameWorld.ts'
import { playInvitePath } from '../../play/session.ts'
import { playTelegramInviteUrl } from '../../telegram/config.ts'
import { useTelegramBackHandler } from '../../telegram/useTelegramBackHandler.ts'
import { useTelegramMainButton } from '../../telegram/useTelegramMainButton.ts'
import { useDevModeEnabled } from '../useDevMode.ts'
import { hapticNotification } from '../../telegram/webApp.ts'
import { PlayLinkStallBanner } from '../components/PlayLinkStallBanner.tsx'
import { PlaySessionLobby } from './PlaySessionLobby.tsx'

export function PlaySession({
  sessionId,
  playerName,
}: {
  sessionId: string
  playerName: string
}) {
  const { messages } = useI18n()
  const devMode = useDevModeEnabled()
  const text = messages.play
  const [playerId] = useState(readPlayerId)
  useEffect(() => {
    setPuzzleSessionId(sessionId)
    return () => {
      setPuzzleSessionId(null)
      setServerSessionElapsedMs(null)
    }
  }, [sessionId])
  const session = useGameSession(sessionId, {
    id: playerId,
    name: playerName,
  })
  const {
    setup,
    phase,
    channelError,
    channelName,
    source,
    players,
    cols,
    rows,
    board,
    play,
    joinGeneration,
    creatorPlayerId,
    applyPresence,
  } = session
  const peerNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of players) map.set(p.id, p.name)
    return map
  }, [players])
  const world = useGameWorld(
    sessionId,
    { id: playerId, name: playerName },
    setup,
    cols,
    rows,
    board,
    play,
    joinGeneration,
    applyPresence,
    peerNames,
    messages.player.fallback,
  )
  const inviteUrl = `${window.location.origin}${playInvitePath(sessionId)}`
  const telegramInviteUrl = playTelegramInviteUrl(sessionId)
  const [copied, setCopied] = useState<'web' | 'telegram' | null>(null)
  const [playing, setPlaying] = useState(false)
  const [keepBoard, setKeepBoard] = useState(false)
  const [showWireTracks, setShowWireTracks] = useState(() =>
    readWireTracksPref(),
  )
  const playRef = useRef<HTMLButtonElement>(null)
  const skipLobby = useRef(peekPreparedSkipLobby(sessionId))
  const grid = setup
    ? chooseGrid(setup.pieceCount, setup.imageWidth, setup.imageHeight)
    : null

  useEffect(() => {
    if (!skipLobby.current) return
    if (phase !== 'live' || !setup) return
    skipLobby.current = false
    clearPreparedSkipLobby()
    const enter = () => {
      setKeepBoard(true)
      setPlaying(true)
    }
    queueMicrotask(enter)
  }, [phase, setup])

  function enterPlay() {
    setKeepBoard(true)
    setPlaying(true)
  }

  function leavePlay() {
    setPlaying(false)
    window.requestAnimationFrame(() => playRef.current?.focus())
  }

  useTelegramBackHandler(leavePlay, playing)
  useTelegramMainButton({
    text: text.play,
    visible: !playing,
    enabled: Boolean(setup),
    onClick: enterPlay,
  })

  useEffect(() => {
    if (!playing) return
    const root = document.documentElement
    const previous = document.body.style.overflow
    const previousRootOverscroll = root.style.overscrollBehavior
    const previousBodyOverscroll = document.body.style.overscrollBehavior
    const previousRootTouch = root.style.touchAction
    const previousBodyTouch = document.body.style.touchAction
    document.body.style.overflow = 'hidden'
    root.style.overscrollBehavior = 'none'
    document.body.style.overscrollBehavior = 'none'
    root.style.touchAction = 'none'
    document.body.style.touchAction = 'none'
    const header = document.querySelector('.topbar')
    if (header instanceof HTMLElement) header.inert = true
    const edgeTouches = new Set<number>()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (fullscreenElement()) return
      if (isImmersive()) {
        setImmersive(false)
        return
      }
      setPlaying(false)
      window.requestAnimationFrame(() => playRef.current?.focus())
    }
    const onTouchStart = (event: TouchEvent) => {
      claimHistoryEdge(event, edgeTouches)
    }
    const onTouchMove = (event: TouchEvent) => {
      holdHistoryEdge(event, edgeTouches)
    }
    const onTouchEnd = (event: TouchEvent) => {
      for (const touch of event.changedTouches) {
        edgeTouches.delete(touch.identifier)
      }
    }
    const edgeListener = { capture: true, passive: false } as const
    window.addEventListener('keydown', onKey)
    window.addEventListener('touchstart', onTouchStart, edgeListener)
    window.addEventListener('touchmove', onTouchMove, edgeListener)
    window.addEventListener('touchend', onTouchEnd, edgeListener)
    window.addEventListener('touchcancel', onTouchEnd, edgeListener)
    return () => {
      document.body.style.overflow = previous
      root.style.overscrollBehavior = previousRootOverscroll
      document.body.style.overscrollBehavior = previousBodyOverscroll
      root.style.touchAction = previousRootTouch
      document.body.style.touchAction = previousBodyTouch
      if (header instanceof HTMLElement) header.inert = false
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('touchstart', onTouchStart, edgeListener)
      window.removeEventListener('touchmove', onTouchMove, edgeListener)
      window.removeEventListener('touchend', onTouchEnd, edgeListener)
      window.removeEventListener('touchcancel', onTouchEnd, edgeListener)
    }
  }, [playing])

  async function copyInvite(kind: 'web' | 'telegram') {
    const value = kind === 'telegram' ? telegramInviteUrl : inviteUrl
    try {
      await navigator.clipboard.writeText(value)
      setCopied(kind)
      hapticNotification('success')
      window.setTimeout(() => setCopied(null), 2000)
    } catch {
      setCopied(null)
      hapticNotification('error')
    }
  }

  return (
    <>
      <PlaySessionLobby
        source={source}
        players={players}
        masterId={world.masterId}
        inviteUrl={inviteUrl}
        telegramInviteUrl={telegramInviteUrl}
        copied={copied}
        onCopy={(kind) => void copyInvite(kind)}
        playRef={playRef}
        setup={setup}
        onPlay={enterPlay}
        devMode={devMode}
        phase={phase}
        sessionId={sessionId}
        playerId={playerId}
        channelName={channelName}
        grid={grid}
        channelError={channelError}
        hidden={playing}
      />
      {keepBoard && setup && world.placements && (
        <PuzzleBoard
          setup={setup}
          active={playing}
          placements={world.placements}
          cursors={world.cursors}
          raisedGroups={world.raisedGroups}
          yieldNonce={world.yieldNonce}
          onLeave={leavePlay}
          onPointer={world.reportPointer}
          onPointerGone={world.reportPointerGone}
          onDrag={world.reportDrag}
          onDragEnd={world.reportDragEnd}
          onDragCancel={world.reportDragCancel}
          showWireTracks={showWireTracks}
          wireTracks={world.wireTracks}
          onWireTracksPrefChange={(enabled) => {
            setShowWireTracks(enabled)
            writeWireTracksPref(enabled)
            event('bootstrap', 'game_debug_wire_tracks', {
              [SESSION_ID_ATTR]: sessionId,
              enabled,
            })
          }}
          devSave={
            devMode ? (
              <DevGameSaveButton
                gameId={sessionId}
                playerId={playerId}
                className="play-mode__save"
              />
            ) : undefined
          }
          players={players}
          selfId={playerId}
          creatorPlayerId={creatorPlayerId}
          untangleVote={world.untangleVote}
          untangleAnimating={world.untangleAnimating}
          onUntangle={world.requestUntangle}
          onUntangleVote={world.castUntangleVote}
          onUntangleVeto={world.vetoUntangle}
          onUntangleConfig={world.setUntangleVoteConfig}
        />
      )}
      <PlayLinkStallBanner stallSeconds={world.linkStallSeconds} />
    </>
  )
}

/** Safari and Chrome start a history swipe in this strip at the screen edge. */
const HISTORY_EDGE_PX = 32

/**
 * A touch that begins on the screen edge is the browser's back or forward
 * swipe. Claiming it here keeps the rest of that gesture for the board.
 */
function claimHistoryEdge(event: TouchEvent, edgeTouches: Set<number>): void {
  if (isPageControl(event.target)) return
  let claimed = false
  for (const touch of event.changedTouches) {
    const atEdge =
      touch.clientX < HISTORY_EDGE_PX ||
      touch.clientX > window.innerWidth - HISTORY_EDGE_PX
    if (!atEdge) continue
    edgeTouches.add(touch.identifier)
    claimed = true
  }
  if (claimed) event.preventDefault()
}

function holdHistoryEdge(event: TouchEvent, edgeTouches: Set<number>): void {
  for (const touch of event.touches) {
    if (!edgeTouches.has(touch.identifier)) continue
    event.preventDefault()
    return
  }
}

function isPageControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('button, a, input, textarea, select, label') !== null
  )
}
