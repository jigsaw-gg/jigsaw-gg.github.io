import type { MousePathSmootherOptions } from './smoother.ts'

/** Dot(velocity, desired) below this ⇒ sharp turn (≈100°). */
const SHARP_TURN_DOT = -0.15
const ARRIVE_RADIUS_PX = 28
const SNAP_RADIUS_PX = 2.5
const STATIONARY_SNAP_PX = 6
const MIN_SPEED_PX_S = 12
const STATIONARY_TARGET_PX_S = 35
const CATCH_UP_DIST_PX = 64

export type SmootherPose = {
  x: number
  y: number
  vx: number
  vy: number
  tx: number
  ty: number
  brakingForTurn: boolean
  targetSpeed: number
}

/** Advance one simulation step toward the delayed pose. `dt` is seconds, already clamped. */
export function integrateStep(
  pose: SmootherPose,
  options: MousePathSmootherOptions,
  dt: number,
): { x: number; y: number } {
  const { cruiseSpeed, maxSpeed, catchUpSec, accel, brake, catchUpAccel } =
    options

  const dx = pose.tx - pose.x
  const dy = pose.ty - pose.y
  const dist = Math.hypot(dx, dy)
  const targetMoving = pose.targetSpeed >= STATIONARY_TARGET_PX_S
  const snapAt =
    !targetMoving && Math.hypot(pose.vx, pose.vy) < cruiseSpeed * 0.35
      ? STATIONARY_SNAP_PX
      : SNAP_RADIUS_PX
  if (dist <= snapAt) {
    pose.x = pose.tx
    pose.y = pose.ty
    pose.vx = 0
    pose.vy = 0
    pose.brakingForTurn = false
    return { x: pose.x, y: pose.y }
  }

  const desiredX = dx / dist
  const desiredY = dy / dist

  // Drop the outward radial component so we never pierce through the target
  // and reverse into a bounce.
  const radial = pose.vx * desiredX + pose.vy * desiredY
  if (radial < 0) {
    pose.vx -= radial * desiredX
    pose.vy -= radial * desiredY
  }

  const speed = Math.hypot(pose.vx, pose.vy)

  if (speed > MIN_SPEED_PX_S) {
    const hx = pose.vx / speed
    const hy = pose.vy / speed
    const align = hx * desiredX + hy * desiredY
    if (align < SHARP_TURN_DOT) pose.brakingForTurn = true
    else if (align > 0.35) pose.brakingForTurn = false
  } else {
    pose.brakingForTurn = false
  }

  // Never approach faster than we can brake to a stop at the delayed pose.
  const stopSpeed = Math.sqrt(2 * brake * dist)
  const catchUpSpeed = dist / Math.max(0.03, catchUpSec)
  // Match the delayed path's own speed — do not project ahead of history.
  const leadSpeed = pose.targetSpeed

  let wantSpeed: number
  if (pose.brakingForTurn) {
    wantSpeed = 0
  } else if (!targetMoving) {
    wantSpeed = Math.min(maxSpeed, stopSpeed, Math.max(leadSpeed, catchUpSpeed))
  } else if (dist < ARRIVE_RADIUS_PX) {
    wantSpeed =
      Math.min(Math.max(cruiseSpeed, leadSpeed), maxSpeed, stopSpeed) *
      (dist / ARRIVE_RADIUS_PX)
  } else {
    const chase = Math.max(cruiseSpeed, leadSpeed, catchUpSpeed)
    wantSpeed = Math.min(
      maxSpeed,
      Math.max(leadSpeed, Math.min(chase, stopSpeed)),
    )
  }

  const wantVx = desiredX * wantSpeed
  const wantVy = desiredY * wantSpeed
  let steerX = wantVx - pose.vx
  let steerY = wantVy - pose.vy
  const steerMag = Math.hypot(steerX, steerY)
  const accelBudget =
    dist > CATCH_UP_DIST_PX && !pose.brakingForTurn ? catchUpAccel : accel
  const maxDeltaV =
    (pose.brakingForTurn || wantSpeed < speed ? brake : accelBudget) * dt
  if (steerMag > maxDeltaV && steerMag > 0) {
    steerX = (steerX / steerMag) * maxDeltaV
    steerY = (steerY / steerMag) * maxDeltaV
  }
  pose.vx += steerX
  pose.vy += steerY

  const nextSpeed = Math.hypot(pose.vx, pose.vy)
  const speedCap = Math.min(maxSpeed, Math.max(stopSpeed, leadSpeed))
  if (nextSpeed > speedCap && nextSpeed > 0) {
    pose.vx = (pose.vx / nextSpeed) * speedCap
    pose.vy = (pose.vy / nextSpeed) * speedCap
  }

  const stepDist = Math.hypot(pose.vx, pose.vy) * dt
  if (stepDist >= dist && !targetMoving) {
    pose.x = pose.tx
    pose.y = pose.ty
    pose.vx = 0
    pose.vy = 0
    pose.brakingForTurn = false
    return { x: pose.x, y: pose.y }
  }

  pose.x += pose.vx * dt
  pose.y += pose.vy * dt
  return { x: pose.x, y: pose.y }
}
