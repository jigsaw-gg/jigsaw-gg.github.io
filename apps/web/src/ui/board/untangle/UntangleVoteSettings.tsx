import { useState } from 'react'
import { useI18n } from '../../i18n/useI18n.ts'
import type { UntangleVoteConfigState } from '../../../play/untangle.ts'

export function UntangleVoteSettings({
  titleId,
  config,
  onClose,
  onSave,
}: {
  titleId: string
  config: UntangleVoteConfigState
  onClose: () => void
  onSave: (approvalPercent: number, timeoutMs: number) => void
}) {
  const { messages } = useI18n()
  const text = messages.play
  const [approval, setApproval] = useState(config.approvalPercent)
  const [timeoutSec, setTimeoutSec] = useState(
    Math.round(config.timeoutMs / 1000),
  )

  return (
    <div
      className="table-background"
      role="presentation"
      onPointerDown={onClose}
    >
      <div
        className="table-background__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="table-background__head">
          <h2 id={titleId} className="table-background__title">
            {text.untangleVoteSettings}
          </h2>
          <button
            type="button"
            className="button table-background__close"
            onClick={onClose}
          >
            {text.backgroundClose}
          </button>
        </div>
        <label className="untangle-settings__field">
          <span>{text.untangleApproval}</span>
          <input
            type="number"
            min={1}
            max={100}
            value={approval}
            onChange={(event) => setApproval(Number(event.target.value))}
          />
        </label>
        <label className="untangle-settings__field">
          <span>{text.untangleTimeout}</span>
          <input
            type="number"
            min={5}
            max={180}
            value={timeoutSec}
            onChange={(event) => setTimeoutSec(Number(event.target.value))}
          />
        </label>
        <button
          type="button"
          className="button"
          onClick={() => {
            onSave(
              Math.min(100, Math.max(1, Math.round(approval) || 80)),
              Math.min(180, Math.max(5, Math.round(timeoutSec) || 60)) * 1000,
            )
            onClose()
          }}
        >
          {text.untangleSaveSettings}
        </button>
      </div>
    </div>
  )
}
