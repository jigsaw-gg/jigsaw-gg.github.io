import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PuzzleBoard } from '../board/puzzleTable/index.ts'
import { DevGameSaveButton } from '../components/DevGameSaveButton.tsx'
import { localizeError } from '../i18n/errors.ts'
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
import {
  clearConfirmedPlayerName,
  readPlayerId,
  readPlayerName,
  suggestPlayerName,
  writePlayerName,
} from '../../playerName.ts'
import { useGameSession } from '../../play/useGameSession.ts'
import { useGameWorld } from '../../play/useGameWorld.ts'
import { playInvitePath } from '../../play/session.ts'
import { playTelegramInviteUrl } from '../../telegram/config.ts'
import { useTelegramBackHandler } from '../../telegram/useTelegramBackHandler.ts'
import { useDevModeEnabled } from '../useDevMode.ts'
import {
  hapticNotification,
  telegramSuggestedPlayerName,
} from '../../telegram/webApp.ts'
import { PlayLinkStallBanner } from '../components/PlayLinkStallBanner.tsx'
import {
  readVisualScenario,
  visualScenarioSilencesServer,
} from '../../debug/visualScenario.ts'
import { usePlaySessionChrome } from './playSessionChrome.ts'
import { copyText } from '../copyText.ts'
import { PlayJoinModal, PlayShareModal } from './PlayEntryModal.tsx'

export function PlaySession({
  sessionId,
  createdName,
}: {
  sessionId: string
  createdName: string | null
}) {
  const navigate = useNavigate()
  const { locale, messages } = useI18n()
  const devMode = useDevModeEnabled()
  const text = messages.play
  const [playerId] = useState(readPlayerId)
  const [skipLobby] = useState(() => peekPreparedSkipLobby(sessionId))
  const [joinedName, setJoinedName] = useState<string | null>(() => {
    if (createdName) return createdName
    if (skipLobby) {
      return readPlayerName() || telegramSuggestedPlayerName() || null
    }
    return null
  })
  const observer = joinedName === null
  const playerName = joinedName ?? ''
  const [nameDraft, setNameDraft] = useState(() => {
    const preset = readPlayerName() || telegramSuggestedPlayerName()
    if (preset) return { locale, name: preset, suggested: false }
    return { locale, name: suggestPlayerName(locale), suggested: true }
  })
  if (nameDraft.suggested && nameDraft.locale !== locale) {
    setNameDraft({
      locale,
      name: telegramSuggestedPlayerName() || suggestPlayerName(locale),
      suggested: true,
    })
  }
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(
    () => Boolean(createdName) && !skipLobby,
  )
  const joinOpen = observer
  const modalOpen = shareOpen || joinOpen
  const playing = !modalOpen && !observer

  useEffect(() => {
    setPuzzleSessionId(sessionId)
    return () => {
      setPuzzleSessionId(null)
      setServerSessionElapsedMs(null)
    }
  }, [sessionId])
  useEffect(() => {
    if (!createdName) return
    const timer = window.setTimeout(clearConfirmedPlayerName, 0)
    return () => window.clearTimeout(timer)
  }, [createdName])
  useEffect(() => {
    if (!skipLobby) return
    clearPreparedSkipLobby()
  }, [skipLobby])

  const session = useGameSession(sessionId, {
    id: playerId,
    name: playerName,
    observer,
  })
  const {
    setup,
    phase,
    channelError,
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
    const map = new Map(session.peerNames)
    for (const p of players) map.set(p.id, p.name)
    return map
  }, [players, session.peerNames])
  const world = useGameWorld(
    sessionId,
    { id: playerId, name: playerName || messages.player.fallback },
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
  const [showWireTracks, setShowWireTracks] = useState(() =>
    readWireTracksPref(),
  )
  const playRef = useRef<HTMLButtonElement>(null)

  const leavePlay = useCallback(() => {
    navigate('/')
  }, [navigate])

  function closeShare() {
    setShareOpen(false)
  }

  function joinAsPlayer(name: string) {
    writePlayerName(name)
    setJoining(true)
    setJoinError(null)
    setJoinedName(name)
  }

  if (joining && !observer && phase === 'live') {
    setJoining(false)
  }
  if (joining && !observer && (phase === 'error' || phase === 'expired')) {
    setJoining(false)
    setJoinedName(null)
    setJoinError(
      channelError ? localizeError(channelError, messages.errors) : text.failed,
    )
  }

  useTelegramBackHandler(leavePlay, playing)
  usePlaySessionChrome(playing, playRef, leavePlay)

  async function copyInvite(kind: 'web' | 'telegram') {
    const value = kind === 'telegram' ? telegramInviteUrl : inviteUrl
    if (await copyText(value)) {
      setCopied(kind)
      hapticNotification('success')
      window.setTimeout(() => setCopied(null), 2000)
      return
    }
    setCopied(null)
    hapticNotification('error')
  }

  return (
    <>
      {setup && world.placements && (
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
          onRotate={world.reportRotate}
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
          holds={world.holds}
          won={world.won}
          serverTimeMs={world.serverTimeMs}
          releaseHoldVote={world.releaseHoldVote}
          onReleaseHold={world.requestReleaseHold}
          onReleaseHoldVote={world.castReleaseHoldVote}
          onReleaseHoldVeto={world.vetoReleaseHold}
          fixEdgeVote={world.fixEdgeVote}
          edgeFixed={world.edgeFixed}
          edgeGroup={world.edgeGroup}
          onFixEdge={world.requestFixEdge}
          onFixEdgeVote={world.castFixEdgeVote}
          onFixEdgeVeto={world.vetoFixEdge}
        />
      )}
      {!setup && phase !== 'error' && phase !== 'expired' && (
        <p className="muted play-entry-status" role="status">
          {text.asking}
        </p>
      )}
      {(phase === 'expired' || phase === 'error' || channelError) &&
        !joinOpen && (
          <p className="banner banner--error play-entry-status" role="alert">
            {phase === 'expired'
              ? text.expiredLede
              : channelError
                ? localizeError(channelError, messages.errors)
                : text.failed}
          </p>
        )}
      {shareOpen && (
        <PlayShareModal
          inviteUrl={inviteUrl}
          telegramInviteUrl={telegramInviteUrl}
          copied={copied}
          onCopy={(kind) => void copyInvite(kind)}
          onClose={closeShare}
        />
      )}
      {joinOpen && (
        <PlayJoinModal
          playerName={nameDraft.name}
          setPlayerName={(name) =>
            setNameDraft((current) => ({
              locale,
              name,
              suggested: current.suggested && name === current.name,
            }))
          }
          joining={joining}
          error={joinError}
          onJoin={joinAsPlayer}
        />
      )}
      <PlayLinkStallBanner
        stallSeconds={world.linkStallSeconds}
        serverOffline={visualScenarioSilencesServer(readVisualScenario())}
      />
    </>
  )
}
