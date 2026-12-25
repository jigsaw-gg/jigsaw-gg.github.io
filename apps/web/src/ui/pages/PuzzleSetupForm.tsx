import { useId, useRef, useState } from 'react'
import { PlayerNameField } from '../components/PlayerNameField.tsx'
import { useI18n } from '../i18n/useI18n.ts'
import { DEFAULT_PIECE_COUNT, GALLERY_IMAGE_URLS } from '../../play/session.ts'
import { parseGameSave, type LoadedGameSave } from '../../debug/gameSave.ts'
import { VisualScenarioField } from '../../debug/VisualScenarioField.tsx'
import { nextAllowedPieceCount } from '../../jigsaw/index.ts'
import {
  PIECE_COUNT_SLIDER_MAX,
  PIECE_COUNT_SLIDER_MIN,
} from '../../core/index.ts'

export function PuzzleSetupForm({
  playerName,
  setPlayerName,
  imageUrl,
  setImageUrl,
  pieceCount,
  setPieceCount,
  rotationEnabled,
  setRotationEnabled,
  seed,
  setSeed,
  imageSize,
  imageFailed,
  grid,
  actualPieces,
  countOk,
  devMode,
  loadedSave,
  setLoadedSave,
  saveError,
  setSaveError,
  saveSizeMismatch,
  startError,
  canStart,
  starting,
  onStart,
}: {
  playerName: string
  setPlayerName: (name: string) => void
  imageUrl: string
  setImageUrl: (url: string) => void
  pieceCount: string
  setPieceCount: (count: string) => void
  rotationEnabled: boolean
  setRotationEnabled: (enabled: boolean) => void
  seed: number | null
  setSeed: (seed: number) => void
  imageSize: { width: number; height: number } | null
  imageFailed: boolean
  grid: { cols: number; rows: number } | null
  actualPieces: number | null
  countOk: boolean
  devMode: boolean
  loadedSave: { name: string; save: LoadedGameSave } | null
  setLoadedSave: (save: { name: string; save: LoadedGameSave } | null) => void
  saveError: string | null
  setSaveError: (error: string | null) => void
  saveSizeMismatch: boolean
  startError: string | null
  canStart: boolean
  starting: boolean
  onStart: () => void
}) {
  const { messages } = useI18n()
  const text = messages.puzzles
  const [galleryOpen, setGalleryOpen] = useState(false)
  const galleryButtonRef = useRef<HTMLButtonElement>(null)
  const piecesInputId = useId()
  const piecesHintId = useId()
  const rotateHintId = useId()
  const requestedCount = Number(pieceCount)
  const requestedCountOk =
    Number.isInteger(requestedCount) && requestedCount >= 1
  const sliderValue = requestedCountOk
    ? Math.min(
        PIECE_COUNT_SLIDER_MAX,
        Math.max(PIECE_COUNT_SLIDER_MIN, requestedCount),
      )
    : DEFAULT_PIECE_COUNT
  const nextPieces =
    imageSize && requestedCountOk
      ? nextAllowedPieceCount(requestedCount, imageSize.width, imageSize.height)
      : null
  const showNextPieces = nextPieces !== null && nextPieces !== requestedCount

  function pickGalleryImage(url: string) {
    setImageUrl(url)
    setLoadedSave(null)
    setGalleryOpen(false)
    galleryButtonRef.current?.focus()
  }

  async function onSaveFile(file: File) {
    const body = await file.text()
    const save = parseGameSave(body)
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
    <div className="setup-layout__form">
      <h1>{text.title}</h1>
      <p className="lede">{text.lede}</p>
      <form
        className="setup"
        onSubmit={(event) => {
          event.preventDefault()
          onStart()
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
        <div className="field">
          <label htmlFor={piecesInputId}>
            <span>{text.pieces}</span>
          </label>
          <span className="field__control field__control--with-next">
            <input
              id={piecesInputId}
              value={pieceCount}
              onChange={(event) => {
                setPieceCount(event.target.value)
                setLoadedSave(null)
              }}
              inputMode="numeric"
              aria-describedby={showNextPieces ? piecesHintId : undefined}
            />
            {showNextPieces ? (
              <span className="field__next" id={piecesHintId}>
                {text.nextPieces(nextPieces)}
              </span>
            ) : null}
          </span>
          <input
            className="piece-slider"
            type="range"
            min={PIECE_COUNT_SLIDER_MIN}
            max={PIECE_COUNT_SLIDER_MAX}
            step={1}
            value={sliderValue}
            aria-label={text.piecesSlider}
            onChange={(event) => {
              setPieceCount(event.target.value)
              setLoadedSave(null)
            }}
          />
        </div>
        <div className="setup__rotate">
          <label className="about-options__option setup__rotate-option">
            <input
              type="checkbox"
              checked={rotationEnabled}
              disabled={loadedSave !== null}
              onChange={(event) => setRotationEnabled(event.target.checked)}
              aria-describedby={rotateHintId}
            />
            {text.rotate}
          </label>
          <p id={rotateHintId} className="field__hint">
            {text.rotateHint}
          </p>
        </div>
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
            <dd>{seed === null ? text.loading : seed}</dd>
          </div>
        </dl>
        {devMode ? <VisualScenarioField /> : null}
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
                {loadedSave.name} — groups and piece positions will be restored.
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
  )
}
