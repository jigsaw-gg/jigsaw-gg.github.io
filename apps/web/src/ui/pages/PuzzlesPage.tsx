import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { PlayerNameField } from '../components/PlayerNameField.tsx'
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
import {
  createSessionId,
  DEFAULT_IMAGE_URL,
  DEFAULT_PIECE_COUNT,
  GALLERY_IMAGE_URLS,
  playInvitePath,
  writeSession,
  type PuzzleSetup,
} from '../../play/session.ts'
import { telegramSuggestedPlayerName } from '../../telegram/webApp.ts'
import { useTelegramMainButton } from '../../telegram/useTelegramMainButton.ts'
import { parseGameSave, type LoadedGameSave } from '../../debug/gameSave.ts'
import { useDevModeEnabled } from '../useDevMode.ts'
import {
  publishAutoCreatedSession,
  readAutoCreateEnabled,
  readPreparedSettings,
  subscribePreparedTestPrefs,
  writePreparedSettings,
} from '../../debug/preparedTest.ts'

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
  const [imageSize, setImageSize] = useState<{
    width: number
    height: number
  } | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  const [loadedPreviewUrl, setLoadedPreviewUrl] = useState<string | null>(null)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const galleryButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let cancelled = false
    const src = imageUrl.trim()
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      setImageSize({ width: img.naturalWidth, height: img.naturalHeight })
      setImageFailed(false)
      setLoadedPreviewUrl(src)
    }
    img.onerror = () => {
      if (cancelled) return
      setImageSize(null)
      setImageFailed(true)
      setLoadedPreviewUrl(null)
    }
    img.src = src
    return () => {
      cancelled = true
    }
  }, [imageUrl])

  const count = Number(pieceCount)
  const countOk = Number.isInteger(count) && count >= 1 && count <= 200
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
      },
    })
  }, [autoCreate, imageUrl, imageSize, countOk, name, count, seed])
  const showPreview =
    loadedPreviewUrl === imageUrl.trim() && loadedPreviewUrl !== ''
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
        }
      : {
          imageUrl: imageUrl.trim(),
          imageWidth: imageSize.width,
          imageHeight: imageSize.height,
          pieceCount: count,
          seed,
        }
    setStarting(true)
    setStartError(null)
    try {
      await createGame({
        gameId: sessionId,
        creatorPlayerId: readPlayerId(),
        creatorDisplayName: name,
        setup,
        rotationEnabled: usingSave?.rotationEnabled ?? false,
        saveJson: usingSave?.raw,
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

  function pickGalleryImage(url: string) {
    setImageUrl(url)
    setLoadedSave(null)
    setGalleryOpen(false)
    galleryButtonRef.current?.focus()
  }

  async function onSaveFile(file: File) {
    const text = await file.text()
    const save = parseGameSave(text)
    if (!save) {
      setLoadedSave(null)
      setSaveError('That file is not a version 1 game save.')
      return
    }
    setSaveError(null)
    setLoadedSave({ name: file.name, save })
    setImageUrl(save.imageUrl)
    setPieceCount(String(save.pieceCount))
    setSeed(save.seed)
  }

  return (
    <main className="page page--puzzles">
      <div className="setup-layout">
        <div className="setup-layout__form">
          <h1>{text.title}</h1>
          <p className="lede">{text.lede}</p>
          <form
            className="setup"
            onSubmit={(event) => {
              event.preventDefault()
              void start()
            }}
          >
            <PlayerNameField
              value={playerName}
              onChange={setPlayerName}
              autoFocus
            />
            <label className="field">
              <span>{text.imageUrl}</span>
              <input
                value={imageUrl}
                onChange={(event) => {
                  setImageUrl(event.target.value)
                  setLoadedSave(null)
                }}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <div className="gallery-pick">
              <button
                ref={galleryButtonRef}
                type="button"
                className="button"
                aria-expanded={galleryOpen}
                aria-controls={galleryOpen ? 'puzzle-gallery' : undefined}
                onClick={() => setGalleryOpen((open) => !open)}
              >
                {text.gallery}
              </button>
              {galleryOpen && (
                <ul className="gallery" id="puzzle-gallery">
                  {GALLERY_IMAGE_URLS.map((url, index) => {
                    const selected = imageUrl.trim() === url
                    return (
                      <li key={url}>
                        <button
                          type="button"
                          className={
                            selected
                              ? 'gallery__choice gallery__choice--selected'
                              : 'gallery__choice'
                          }
                          aria-pressed={selected}
                          onClick={() => pickGalleryImage(url)}
                        >
                          <img src={url} alt={text.galleryImage(index + 1)} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            <label className="field">
              <span>{text.pieces}</span>
              <input
                value={pieceCount}
                onChange={(event) => {
                  setPieceCount(event.target.value)
                  setLoadedSave(null)
                }}
                inputMode="numeric"
              />
            </label>
            <dl className="facts setup__facts">
              <div>
                <dt>{text.imageSize}</dt>
                <dd>
                  {imageSize
                    ? `${imageSize.width} × ${imageSize.height}`
                    : imageFailed
                      ? text.unavailable
                      : text.loading}
                </dd>
              </div>
              <div>
                <dt>{text.arrangement}</dt>
                <dd>
                  {grid && actualPieces !== null
                    ? `${grid.cols} × ${grid.rows} · ${text.pieceCount(actualPieces)}`
                    : countOk
                      ? imageFailed
                        ? text.unavailable
                        : text.loading
                      : '—'}
                </dd>
              </div>
              <div>
                <dt>{text.seed}</dt>
                <dd>{seed}</dd>
              </div>
            </dl>
            {devMode ? (
              <div className="dev-load">
                <label className="button">
                  Load save
                  <input
                    className="dev-load__file"
                    type="file"
                    accept="application/json,.json"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) void onSaveFile(file)
                    }}
                  />
                </label>
                {loadedSave ? (
                  <p className="muted">
                    {loadedSave.name} — groups and piece positions will be
                    restored.
                  </p>
                ) : null}
              </div>
            ) : null}
            {saveSizeMismatch && (
              <p className="banner banner--error" role="alert">
                Image size does not match the save file.
              </p>
            )}
            {saveError && (
              <p className="banner banner--error" role="alert">
                {saveError}
              </p>
            )}
            {imageFailed && (
              <p className="banner banner--error" role="alert">
                {text.imageError}
              </p>
            )}
            {startError && (
              <p className="banner banner--error" role="alert">
                {startError}
              </p>
            )}
            <button type="submit" className="button" disabled={!canStart}>
              {starting ? text.starting : text.start}
            </button>
          </form>
        </div>
        <div className="setup-preview">
          <div className="setup-preview__frame">
            {showPreview && (
              <img
                className="setup-preview__image"
                src={loadedPreviewUrl}
                alt={text.imagePreview}
              />
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
