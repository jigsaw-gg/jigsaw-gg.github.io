/** Server `MergeResult.reject_reason` when an earlier join already won. */
export const MERGE_RETRY_REASON = 'retry in 100 ms'

/** How long the client waits before sending the one retry the server asked for. */
export const MERGE_RETRY_AFTER_MS = 100

const MAX_WAITING = 4
const MAX_RETRIES = 1

export type MergeRequest = {
  movingGroupId: number
  targetGroupId: number
  movingMembers: number[]
  targetMembers: number[]
  movingAnchorXQ: number
  movingAnchorYQ: number
  clientMergeId: bigint
}

export type MergeGate = {
  /** The join currently on the wire. */
  inflight: MergeRequest | null
  /** Joins that arrived while `inflight` was out. Sent one at a time after it settles. */
  waiting: MergeRequest[]
  /** Resends of `inflight` after a retry reply. */
  retries: number
  timer: number
}

export function createMergeGate(): MergeGate {
  return { inflight: null, waiting: [], retries: 0, timer: 0 }
}

export function cancelMergeGate(gate: MergeGate): void {
  if (gate.timer) window.clearTimeout(gate.timer)
  gate.timer = 0
  gate.inflight = null
  gate.waiting = []
  gate.retries = 0
}

/**
 * Send `request` now, or hold it until the join already on the wire settles.
 * A held request is not sent in parallel with that one.
 */
export function offerMerge(
  gate: MergeGate,
  request: MergeRequest,
  send: (request: MergeRequest) => void,
): void {
  if (gate.inflight) {
    if (gate.waiting.length < MAX_WAITING) gate.waiting.push(request)
    return
  }
  start(gate, request, send)
}

export type MergeSettle = 'accepted' | 'retry' | 'denied'

/**
 * First arrival already won. `retry` schedules one resend of the in-flight
 * join. A hard reject drops anything still waiting.
 */
export function settleMerge(
  gate: MergeGate,
  accepted: boolean,
  rejectReason: string | undefined,
  send: (request: MergeRequest) => void,
): MergeSettle {
  if (accepted) {
    gate.inflight = null
    gate.retries = 0
    const next = gate.waiting.shift()
    if (next) start(gate, next, send)
    return 'accepted'
  }
  if (
    rejectReason === MERGE_RETRY_REASON &&
    gate.inflight &&
    gate.retries < MAX_RETRIES
  ) {
    const again = gate.inflight
    gate.retries += 1
    if (gate.timer) window.clearTimeout(gate.timer)
    gate.timer = window.setTimeout(() => {
      gate.timer = 0
      if (gate.inflight !== again) return
      send(again)
    }, MERGE_RETRY_AFTER_MS)
    return 'retry'
  }
  if (gate.timer) window.clearTimeout(gate.timer)
  gate.timer = 0
  gate.inflight = null
  gate.waiting = []
  gate.retries = 0
  return 'denied'
}

function start(
  gate: MergeGate,
  request: MergeRequest,
  send: (request: MergeRequest) => void,
): void {
  gate.retries = 0
  gate.inflight = request
  send(request)
}
