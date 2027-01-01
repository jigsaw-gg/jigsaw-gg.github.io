import type { HoldView } from '../../../play/holds.ts'
import { playerNameWithAnimal } from '../../../playerAnimal.ts'
import { cursorColor, idFromIndex } from '../../../world/groups/index.ts'
import type { Placement } from '../../../world/placement/index.ts'
import { useI18n } from '../../i18n/useI18n.ts'

export function HoldBadges({
  holds,
  placements,
  players,
  cols,
  zoom,
}: {
  holds: readonly HoldView[]
  placements: readonly Placement[]
  players: readonly { id: string; name: string; self: boolean }[]
  cols: number
  zoom: number
}) {
  const { messages } = useI18n()
  const names = new Map(players.map((player) => [player.id, player.name]))
  const selfId = players.find((player) => player.self)?.id
  const scale = zoom > 0 ? 1 / zoom : 1
  return (
    <>
      {holds.map((hold) => {
        if (hold.playerId === selfId) return null
        const anchorId = idFromIndex(hold.anchorPieceIndex, cols)
        const target =
          placements.find((item) => item.id === anchorId) ??
          placements.find((item) => item.group === hold.group)
        if (!target) return null
        const name = names.get(hold.playerId)?.trim() || hold.playerId
        return (
          <div
            key={`${hold.playerId}:${hold.groupId}`}
            className="hold-badge"
            style={{
              left: target.x,
              top: target.y,
              color: cursorColor(hold.playerId),
              transform: `scale(${scale})`,
            }}
          >
            <span>{messages.play.heldBy(playerNameWithAnimal(name))}</span>
          </div>
        )
      })}
    </>
  )
}
