import type { Tick } from '../../network/gen/game_pb.ts'
import type { TickWireMeta } from '../../network/syncSession.ts'
import type { WorldRun } from './runtime.ts'
import { acceptWorldTick } from './tickAccept.ts'
import { projectWorldTick } from './tickProject.ts'

export function handleWorldTick(
  run: WorldRun,
  tick: Tick,
  wire?: TickWireMeta,
): void {
  const accepted = acceptWorldTick(run, tick)
  if (!accepted) return
  if (wire) run.setServerTimeMs(Number(wire.serverTimeMs))
  projectWorldTick(run, tick, wire, accepted)
}
