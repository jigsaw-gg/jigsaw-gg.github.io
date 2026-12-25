import type { ReactNode } from 'react'
import { writeCheatPref } from '../../../debug/cheatPref.ts'
import { FullscreenButton } from '../../components/FullscreenButton.tsx'
import { WinCelebration } from '../../components/WinCelebration.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import {
  GamepadIcon,
  ThumbStick,
  TriangleGlyph,
  type HandoverView,
  type ThumbStickView,
} from './boardChrome.tsx'

export function PuzzleTableChrome({
  padPointer,
  padHoverGroup,
  gamepadBlink,
  celebrating,
  gamepadConnected,
  gamepadHelpOpen,
  rotationEnabled,
  helpOpenRef,
  setGamepadHelpOpen,
  devMode,
  showWireTracks,
  onWireTracksPrefChange,
  cheat,
  setCheat,
  setCheatHoverId,
  onLeave,
  devSave,
  panStick,
  cruiseStick,
  handover,
}: {
  padPointer: { x: number; y: number } | null
  padHoverGroup: string | null
  gamepadBlink: boolean
  celebrating: boolean
  gamepadConnected: boolean
  gamepadHelpOpen: boolean
  rotationEnabled: boolean
  helpOpenRef: { current: boolean }
  setGamepadHelpOpen: (open: boolean) => void
  devMode: boolean
  showWireTracks?: boolean
  onWireTracksPrefChange?: (enabled: boolean) => void
  cheat: boolean
  setCheat: (enabled: boolean) => void
  setCheatHoverId: (id: string | null) => void
  onLeave: () => void
  devSave?: ReactNode
  panStick: ThumbStickView | null
  cruiseStick: ThumbStickView | null
  handover: HandoverView | null
}) {
  const { messages } = useI18n()
  return (
    <>
      {padPointer ? (
        <div
          className={
            padHoverGroup
              ? 'gamepad-pointer gamepad-pointer--hot'
              : 'gamepad-pointer'
          }
          aria-hidden="true"
          style={{ left: padPointer.x, top: padPointer.y }}
        />
      ) : null}
      {gamepadBlink ? (
        <div
          className="gamepad-blink"
          role="img"
          aria-label={messages.play.gamepad}
        >
          <GamepadIcon />
        </div>
      ) : null}
      {celebrating ? <WinCelebration label={messages.play.win} /> : null}
      {gamepadConnected && !gamepadHelpOpen ? (
        <div className="gamepad-help-cue" aria-hidden="true">
          <span>{messages.play.gamepadHelpCue}</span>
          <span className="gamepad-help-cue__sep">–</span>
          <TriangleGlyph className="gamepad-help-cue__glyph" />
        </div>
      ) : null}
      {gamepadHelpOpen ? (
        <div
          className="gamepad-help"
          role="dialog"
          aria-modal="true"
          aria-label={messages.play.gamepadHelpTitle}
        >
          <div className="gamepad-help__panel">
            <div className="gamepad-help__head">
              <h2 className="gamepad-help__title">
                {messages.play.gamepadHelpTitle}
              </h2>
              <button
                type="button"
                className="button gamepad-help__close"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => {
                  helpOpenRef.current = false
                  setGamepadHelpOpen(false)
                }}
              >
                {messages.play.gamepadHelpClose}
              </button>
            </div>
            <ul className="gamepad-help__list">
              {(
                [
                  ['△', messages.play.gamepadHelp.triangle],
                  ['L stick', messages.play.gamepadHelp.leftStick],
                  ['R stick', messages.play.gamepadHelp.rightStick],
                  ['L1', messages.play.gamepadHelp.l1],
                  ['R1', messages.play.gamepadHelp.r1],
                  ['L2', messages.play.gamepadHelp.l2],
                  ['R2', messages.play.gamepadHelp.r2],
                  ['D-pad', messages.play.gamepadHelp.dpad],
                  ['✕', messages.play.gamepadHelp.cross],
                  ...(rotationEnabled
                    ? ([
                        ['○', messages.play.gamepadHelp.circle],
                        ['□', messages.play.gamepadHelp.square],
                      ] as const)
                    : []),
                ] as const
              ).map(([control, detail]) => (
                <li key={control} className="gamepad-help__row">
                  <span className="gamepad-help__control">{control}</span>
                  <span className="gamepad-help__detail">{detail}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {devMode ? (
        <div
          className="play-dev-toggles"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {onWireTracksPrefChange ? (
            <label className="play-dev-toggle">
              <input
                type="checkbox"
                checked={Boolean(showWireTracks)}
                onChange={(event) =>
                  onWireTracksPrefChange(event.target.checked)
                }
              />
              <span>Wire tracks (1s)</span>
            </label>
          ) : null}
          <label className="play-dev-toggle">
            <input
              type="checkbox"
              checked={cheat}
              onChange={(event) => {
                const enabled = event.target.checked
                setCheat(enabled)
                writeCheatPref(enabled)
                if (!enabled) setCheatHoverId(null)
              }}
            />
            <span>Cheat</span>
          </label>
        </div>
      ) : null}
      <button
        type="button"
        className="button play-mode__leave"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onLeave}
      >
        {messages.play.back}
      </button>
      {devSave}
      <FullscreenButton className="play-mode__fullscreen" />
      {panStick ? <ThumbStick stick={panStick} /> : null}
      {cruiseStick ? <ThumbStick stick={cruiseStick} /> : null}
      {handover ? (
        <div
          className="thumb-handover"
          style={{ left: handover.x, top: handover.y }}
          role="status"
          aria-label={
            handover.marks === '>>>'
              ? messages.play.handoverRight
              : messages.play.handoverLeft
          }
        >
          {handover.marks}
        </div>
      ) : null}
    </>
  )
}
