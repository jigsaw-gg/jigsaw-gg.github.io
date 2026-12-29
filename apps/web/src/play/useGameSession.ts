import { useCallback, useEffect, useMemo, useState } from 'react'
import { playError } from './errorCodes.ts'
import { event, PLAYER_ID_ATTR, SESSION_ID_ATTR } from '../otel/index.ts'
import { writeSession, type PuzzleSetup } from './session.ts'
import { SESSION_STORAGE_PREFIX, WORLD_STORAGE_PREFIX } from './storageTtl.ts'
import { isWebTransportEnabled } from '../core/transportPrefs.ts'
import {
  GameHttpError,
  type BoardSnapshotJson,
  type PlayEndpoints,
} from '../network/gameClient.ts'
import { joinGame, leaveGame } from '../network/sessionClient.ts'

export type SessionPhase = 'connecting' | 'live' | 'error' | 'expired'

export interface SessionPlayer {
  id: string
  name: string
  self: boolean
  /** Joins this player has committed. */
  connections: number
}

export interface GameSessionState {
  setup: PuzzleSetup | null
  phase: SessionPhase
  channelError: string | null
  channelName: string
  source: 'cache' | 'server' | null
  players: SessionPlayer[]
  /** Last non-empty display name for every player seen in presence, including offline. */
  peerNames: ReadonlyMap<string, string>
  cols: number | null
  rows: number | null
  board: BoardSnapshotJson | null
  play: PlayEndpoints | null
  joinGeneration: number
  creatorPlayerId: string
  applyPresence: (
    players: {
      playerId: string
      displayName: string
      online: boolean
      connections?: number
    }[],
  ) => void
}

function clearLocalGameCaches(sessionId: string): void {
  try {
    localStorage.removeItem(`${SESSION_STORAGE_PREFIX}${sessionId}`)
    const prefix = `${WORLD_STORAGE_PREFIX}${sessionId}:`
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

export function useGameSession(
  sessionId: string,
  player: { id: string; name: string; observer: boolean },
): GameSessionState {
  const [setup, setSetup] = useState<PuzzleSetup | null>(null)
  const [phase, setPhase] = useState<SessionPhase>('connecting')
  const [channelError, setChannelError] = useState<string | null>(null)
  const [source, setSource] = useState<'cache' | 'server' | null>(null)
  const [peers, setPeers] = useState<{ id: string; name: string }[]>([])
  const [peerNames, setPeerNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  )
  const [connectionCounts, setConnectionCounts] = useState<
    ReadonlyMap<string, number>
  >(new Map())
  const [cols, setCols] = useState<number | null>(null)
  const [rows, setRows] = useState<number | null>(null)
  const [board, setBoard] = useState<BoardSnapshotJson | null>(null)
  const [play, setPlay] = useState<PlayEndpoints | null>(null)
  const [joinGeneration, setJoinGeneration] = useState(0)
  const [creatorPlayerId, setCreatorPlayerId] = useState('')
  const [selfPresenceName, setSelfPresenceName] = useState('')

  const applyPresence = useCallback(
    (
      list: {
        playerId: string
        displayName: string
        online: boolean
        connections?: number
      }[],
    ) => {
      setConnectionCounts((prev) => {
        const next = new Map(prev)
        for (const entry of list) {
          next.set(entry.playerId, entry.connections ?? 0)
        }
        return next
      })
      const mine = list.find((entry) => entry.playerId === player.id)
      const mineName = mine?.displayName.trim() ?? ''
      if (mineName) setSelfPresenceName(mineName)
      setPeerNames((prev) => {
        const next = new Map(prev)
        for (const entry of list) {
          const name = entry.displayName.trim()
          if (name) next.set(entry.playerId, name)
        }
        return next
      })
      setPeers((prev) => {
        const known = new Map(prev.map((peer) => [peer.id, peer.name]))
        for (const entry of list) {
          const name = entry.displayName.trim()
          if (name) known.set(entry.playerId, name)
        }
        return list
          .filter((entry) => entry.playerId !== player.id && entry.online)
          .map((entry) => ({
            id: entry.playerId,
            name: known.get(entry.playerId) || entry.displayName.trim(),
          }))
          .sort(
            (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
          )
      })
    },
    [player.id],
  )

  useEffect(() => {
    let cancelled = false

    void (async () => {
      setPhase('connecting')
      setChannelError(null)
      try {
        const result = await joinGame({
          gameId: sessionId,
          playerId: player.id,
          displayName: player.observer ? '' : player.name,
          // TRANSPORT_PREFERENCE_WEBSOCKET=2, AUTO=3
          preferredTransport: isWebTransportEnabled() ? 3 : 2,
          observer: player.observer,
        })
        if (cancelled) return
        writeSession(sessionId, result.setup)
        setSetup(result.setup)
        setSource('server')
        setCols(result.cols)
        setRows(result.rows)
        setBoard(result.board)
        setPlay(result.play)
        setCreatorPlayerId(result.creatorPlayerId)
        applyPresence(result.players)
        setPhase('live')
        setJoinGeneration((n) => n + 1)
        event('networking', 'game_session_live', {
          [SESSION_ID_ATTR]: sessionId,
          [PLAYER_ID_ATTR]: player.id,
          cols: result.cols,
          rows: result.rows,
          boardPieces: result.board?.pieces.length ?? 0,
          playerCount: result.players.length,
        })
      } catch (err) {
        if (cancelled) return
        if (err instanceof GameHttpError) {
          if (
            err.status === 404 ||
            err.code === 'not_found' ||
            /expir/i.test(err.message) ||
            /not found/i.test(err.message)
          ) {
            clearLocalGameCaches(sessionId)
            setPhase('expired')
            setChannelError(err.message || playError('channelJoin'))
            setSetup(null)
            event('networking', 'game_session_expired', {
              [SESSION_ID_ATTR]: sessionId,
              status: err.status,
              code: err.code,
            })
            return
          }
          setPhase('error')
          setChannelError(err.message || playError('channelJoin'))
          event('networking', 'game_session_error', {
            [SESSION_ID_ATTR]: sessionId,
            status: err.status,
            code: err.code,
            message: err.message,
          })
          return
        }
        setPhase('error')
        const message =
          err instanceof Error ? err.message : playError('connection')
        setChannelError(message)
        event('networking', 'game_session_error', {
          [SESSION_ID_ATTR]: sessionId,
          message,
        })
      }
    })()

    return () => {
      cancelled = true
    }
  }, [sessionId, player.id, player.name, player.observer, applyPresence])

  useEffect(() => {
    return () => {
      void leaveGame(sessionId, player.id)
    }
  }, [sessionId, player.id])

  const players = useMemo<SessionPlayer[]>(() => {
    const others = peers.map((peer) => ({
      ...peer,
      self: false,
      connections: connectionCounts.get(peer.id) ?? 0,
    }))
    if (player.observer) return others
    return [
      {
        id: player.id,
        name: selfPresenceName || player.name,
        self: true,
        connections: connectionCounts.get(player.id) ?? 0,
      },
      ...others,
    ]
  }, [
    player.id,
    player.name,
    player.observer,
    selfPresenceName,
    peers,
    connectionCounts,
  ])

  return {
    setup,
    phase,
    channelError,
    channelName: `game:${sessionId}`,
    source,
    players,
    peerNames,
    cols,
    rows,
    board,
    play,
    joinGeneration,
    creatorPlayerId,
    applyPresence,
  }
}
