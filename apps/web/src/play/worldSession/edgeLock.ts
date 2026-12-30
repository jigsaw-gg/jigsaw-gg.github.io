import { idFromIndex } from '../../world/groups/index.ts'
import type { WorldRun } from './runtime.ts'

export function noteEdgeLock(
  run: WorldRun,
  edgeFixed: boolean,
  edgeGroupId: number,
): void {
  const cols = run.builtRef.current?.cols
  const group =
    edgeFixed && cols && cols > 0 ? idFromIndex(edgeGroupId, cols) : null
  if (run.edgeFixed === edgeFixed && run.edgeGroup === group) return
  run.edgeFixed = edgeFixed
  run.edgeGroup = group
  run.setEdgeFixed(edgeFixed)
  run.setEdgeGroup(group)
}
