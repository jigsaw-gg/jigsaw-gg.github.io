import { useEffect, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { createGame, GameHttpError } from '../../play/lobby.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import {
  normalizePlayerName,
  readPlayerId,
  readPlayerName,
  rememberConfirmedPlayerName,
  writePlayerName,
} from '../../playerName.ts'
import { chooseGrid } from '../../jigsaw/index.ts'
import { MAX_PIECE_COUNT, MIN_PIECE_COUNT } from '../../core/index.ts'
import {
  createSessionId,
  DEFAULT_IMAGE_URL,
  DEFAULT_PIECE_COUNT,
  playInvitePath,
  writeSession,
  type PuzzleSetup,
} from '../../play/session.ts'
import { telegramSuggestedPlayerName } from '../../telegram/webApp.ts'
import { useTelegramMainButton } from '../../telegram/useTelegramMainButton.ts'
import type { LoadedGameSave } from '../../debug/gameSave.ts'
import { readVisualScenario } from '../../debug/visualScenario.ts'
import { useDevModeEnabled } from '../useDevMode.ts'
import {
  publishAutoCreatedSession,
  readAutoCreateEnabled,
  readPreparedSettings,
  subscribePreparedTestPrefs,
  writePreparedSettings,
} from '../../debug/preparedTest.ts'
import { PuzzlePreview } from './PuzzlePreview.tsx'
import { PuzzleSetupForm } from './PuzzleSetupForm.tsx'

function initialPuzzleFormState(): {
  playerName: string
  imageUrl: string
  pieceCount: string
  seed: number
} {
  const prepared = readPreparedSettings()
  if (prepared) {
    return {
      playerName: prepared.playerName,
      imageUrl: prepared.setup.imageUrl,
      pieceCount: String(prepared.setup.pieceCount),
      seed: prepared.setup.seed,
    }
  }
  return {
    playerName: readPlayerName() || telegramSuggestedPlayerName(),
    imageUrl: DEFAULT_IMAGE_URL,
    pieceCount: String(DEFAULT_PIECE_COUNT),
    seed: crypto.getRandomValues(new Uint32Array(1))[0],
  }
}

export function PuzzlesPage() {
  const navigate = useNavigate()
  const { messages } = useI18n()
  const text = messages.puzzles
  const [initialForm] = useState(() => initialPuzzleFormState())
  const [playerName, setPlayerName] = useState(() => initialForm.playerName)
  const [imageUrl, setImageUrl] = useState(() => initialForm.imageUrl)
  const [pieceCount, setPieceCount] = useState(() => initialForm.pieceCount)
  const [rotationEnabled, setRotationEnabled] = useState(
    () => readPreparedSettings()?.setup.rotationEnabled === true,
  )
  const [seed, setSeed] = useState(() => initialForm.seed)
  const [loadedSave, setLoadedSave] = useState<{
    name: string
    save: LoadedGameSave
  } | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const autoCreate = useSyncExternalStore(
    subscribePreparedTestPrefs,
    readAutoCreateEnabled,
    () => false,
  )
  const devMode = useDevModeEnabled()
  const [imageLoad, setImageLoad] = useState<{
    url: string
    size: { width: number; height: number } | null
    failed: boolean
  } | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const src = imageUrl.trim()
    if (!src) return
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      setImageLoad({
        url: src,
        size: { width: img.naturalWidth, height: img.naturalHeight },
        failed: false,
      })
    }
    img.onerror = () => {
      if (cancelled) return
      setImageLoad({ url: src, size: null, failed: true })
    }
    img.src = src
    return () => {
      cancelled = true
    }
  }, [imageUrl])

  const previewSrc = imageUrl.trim()
  const imageSize = imageLoad?.url === previewSrc ? imageLoad.size : null
  const imageFailed =
    previewSrc === '' || (imageLoad?.url === previewSrc && imageLoad.failed)

  const count = Number(pieceCount)
  const countOk =
    Number.isInteger(count) &&
    count >= MIN_PIECE_COUNT &&
    count <= MAX_PIECE_COUNT
  const name = normalizePlayerName(playerName)
  const saveSizeMismatch =
    loadedSave !== null &&
    imageSize !== null &&
    (imageSize.width !== loadedSave.save.imageWidth ||
      imageSize.height !== loadedSave.save.imageHeight)
  const canStart =
    imageSize !== null &&
    countOk &&
    name !== null &&
    !starting &&
    !saveSizeMismatch

  useEffect(() => {
    if (!autoCreate || !imageSize || !countOk || !name) return
    writePreparedSettings({
      playerName: name,
      setup: {
        imageUrl: imageUrl.trim(),
        imageWidth: imageSize.width,
        imageHeight: imageSize.height,
        pieceCount: count,
        seed,
        rotationEnabled,
      },
    })
  }, [
    autoCreate,
    imageUrl,
    imageSize,
    countOk,
    name,
    count,
    seed,
    rotationEnabled,
  ])
  const showPreview = previewSrc !== '' && !imageFailed
  const grid =
    imageSize && countOk
      ? chooseGrid(count, imageSize.width, imageSize.height)
      : null
  const actualPieces = grid ? grid.cols * grid.rows : null

  async function start() {
    if (!imageSize || !countOk || !name || starting || saveSizeMismatch) return
    writePlayerName(name)
    rememberConfirmedPlayerName(name)
    const sessionId = createSessionId()
    const usingSave = loadedSave?.save
    const setup: PuzzleSetup = usingSave
      ? {
          imageUrl: usingSave.imageUrl,
          imageWidth: usingSave.imageWidth,
          imageHeight: usingSave.imageHeight,
          pieceCount: usingSave.pieceCount,
          seed: usingSave.seed,
          rotationEnabled: usingSave.rotationEnabled,
        }
      : {
          imageUrl: imageUrl.trim(),
          imageWidth: imageSize.width,
          imageHeight: imageSize.height,
          pieceCount: count,
          seed,
          rotationEnabled,
        }
    setStarting(true)
    setStartError(null)
    try {
      await createGame({
        gameId: sessionId,
        creatorPlayerId: readPlayerId(),
        creatorDisplayName: name,
        setup,
        saveJson: usingSave?.raw,
        visualScenario: readVisualScenario(),
      })
      event('bootstrap', 'puzzle_create', {
        [SESSION_ID_ATTR]: sessionId,
        sessionId,
        pieceCount: count,
        seed,
      })
      writeSession(sessionId, setup)
      if (autoCreate) {
        writePreparedSettings({ playerName: name, setup })
        publishAutoCreatedSession({
          sessionId,
          createdAtMs: Date.now(),
        })
      }
      navigate(playInvitePath(sessionId))
    } catch (err) {
      const message =
        err instanceof GameHttpError
          ? err.message
          : err instanceof Error
            ? err.message
            : text.createFailed
      event('bootstrap', 'puzzle_create_failed', {
        [SESSION_ID_ATTR]: sessionId,
        message,
        status: err instanceof GameHttpError ? err.status : undefined,
        code: err instanceof GameHttpError ? err.code : undefined,
      })
      setStartError(message)
      setStarting(false)
    }
  }

  useTelegramMainButton({
    text: text.start,
    visible: true,
    enabled: canStart,
    onClick: () => {
      void start()
    },
  })

  return (
    <main className="page page--puzzles">
      <p className="puzzles-intro">{text.intro}</p>
      <div className="setup-layout">
        <PuzzleSetupForm
          playerName={playerName}
          setPlayerName={setPlayerName}
          imageUrl={imageUrl}
          setImageUrl={setImageUrl}
          pieceCount={pieceCount}
          setPieceCount={setPieceCount}
          rotationEnabled={
            loadedSave ? loadedSave.save.rotationEnabled : rotationEnabled
          }
          setRotationEnabled={setRotationEnabled}
          seed={typeof window === 'undefined' ? null : seed}
          setSeed={setSeed}
          imageSize={imageSize}
          imageFailed={imageFailed}
          grid={grid}
          actualPieces={actualPieces}
          countOk={countOk}
          devMode={devMode}
          loadedSave={loadedSave}
          setLoadedSave={setLoadedSave}
          saveError={saveError}
          setSaveError={setSaveError}
          saveSizeMismatch={saveSizeMismatch}
          startError={startError}
          canStart={canStart}
          starting={starting}
          onStart={() => {
            void start()
          }}
        />
        <div className="setup-preview">
          {showPreview ? (
            <PuzzlePreview
              src={previewSrc}
              alt={text.imagePreview}
              imageSize={imageSize}
              pieceCount={countOk ? count : null}
              seed={seed}
            />
          ) : (
            <div className="setup-preview__frame" />
          )}
        </div>
      </div>
    </main>
  )
}
