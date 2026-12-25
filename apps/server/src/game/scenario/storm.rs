//! SEZ3S joiner, as the server recorded that play stream.
//!
//! 32 attaches over 105.8 s. Cursor freezes while the link is down. One claim,
//! then `move_held` after the hold is gone. No merges.

use super::script::{BoardGeom, GrabScript, HOLD_MS, ScriptPose};

/// Attach offsets from the first play attach, milliseconds. Session SEZ3S,
/// player XGCEK.
pub(crate) const ATTACH_MS: [f32; 32] = [
    0.0, 6170.0, 10360.0, 10760.0, 13800.0, 16710.0, 19770.0, 22780.0, 25720.0, 28740.0, 31700.0,
    34690.0, 41590.0, 45780.0, 49970.0, 54150.0, 58390.0, 61210.0, 65490.0, 65590.0, 69780.0,
    71640.0, 73980.0, 78760.0, 79910.0, 84100.0, 85180.0, 88050.0, 88280.0, 91570.0, 92470.0,
    105840.0,
];

/// Drop this long before the next attach, unless the previous attach is closer.
const DROP_LEAD_MS: f32 = 1_500.0;
const DROP_AFTER_ATTACH_MS: f32 = 50.0;
/// Claim landed 28.86 s after the first attach.
pub(crate) const CLAIM_MS: f32 = 28_856.0;
/// `move_held accepted=false` offsets from the first attach.
pub(crate) const STALE_HELD_MS: [f32; 7] = [
    6_231.0, 13_878.0, 16_790.0, 69_845.0, 74_046.0, 74_077.0, 74_151.0,
];
/// Host presence dropped about 10 s after the last attach.
pub(crate) const LEAVE_AFTER_LAST_MS: f32 = 10_000.0;
const CURSOR_MOVE_MS: f32 = 1_400.0;
/// Return to the claimed piece so the observer can lock the grab offset.
const CLAIM_RETURN_MS: f32 = 1_400.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StormLink {
    Stay,
    Drop,
    Attach,
    Leave,
}

#[derive(Debug)]
pub(crate) struct StormPlay {
    next_drop: usize,
    next_attach: usize,
    next_stale: usize,
    claimed: bool,
    holding: bool,
    left: bool,
    pub offline: bool,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct StormStep {
    pub pose: ScriptPose,
    pub send_cursor: bool,
    pub link: StormLink,
    pub grab: Option<GrabScript>,
    pub stale_held: bool,
}

impl StormPlay {
    pub(crate) fn new() -> Self {
        Self {
            next_drop: 1,
            next_attach: 1,
            next_stale: 0,
            claimed: false,
            holding: false,
            left: false,
            offline: false,
        }
    }

    pub(crate) fn step(&mut self, geom: &BoardGeom, elapsed_ms: f32) -> Option<StormStep> {
        if self.left {
            return None;
        }
        let pose = storm_pose(geom, elapsed_ms);
        if elapsed_ms >= ATTACH_MS[ATTACH_MS.len() - 1] + LEAVE_AFTER_LAST_MS {
            self.left = true;
            self.offline = true;
            return Some(StormStep {
                pose,
                send_cursor: false,
                link: StormLink::Leave,
                grab: None,
                stale_held: false,
            });
        }
        if self.next_drop < ATTACH_MS.len() && elapsed_ms >= drop_at(self.next_drop) {
            self.next_drop += 1;
            self.offline = true;
            self.holding = false;
            return Some(StormStep {
                pose,
                send_cursor: false,
                link: StormLink::Drop,
                grab: None,
                stale_held: false,
            });
        }
        if self.next_attach < ATTACH_MS.len() && elapsed_ms >= ATTACH_MS[self.next_attach] {
            self.next_attach += 1;
            self.offline = false;
            return Some(StormStep {
                pose,
                send_cursor: true,
                link: StormLink::Attach,
                grab: None,
                stale_held: false,
            });
        }
        if self.offline {
            return Some(StormStep {
                pose,
                send_cursor: false,
                link: StormLink::Stay,
                grab: None,
                stale_held: false,
            });
        }
        let mut grab = None;
        if !self.claimed && elapsed_ms >= CLAIM_MS {
            self.claimed = true;
            self.holding = true;
            grab = Some(hold_grab(geom, elapsed_ms, true));
        } else if self.holding {
            grab = Some(hold_grab(geom, elapsed_ms, false));
        }
        let mut stale_held = false;
        if self.next_stale < STALE_HELD_MS.len() && elapsed_ms >= STALE_HELD_MS[self.next_stale] {
            self.next_stale += 1;
            stale_held = true;
            grab = None;
        }
        Some(StormStep {
            pose,
            send_cursor: true,
            link: StormLink::Stay,
            grab,
            stale_held,
        })
    }
}

pub(crate) fn drop_at(attach_index: usize) -> f32 {
    let attach = ATTACH_MS[attach_index];
    let prev = ATTACH_MS[attach_index - 1];
    (attach - DROP_LEAD_MS).max(prev + DROP_AFTER_ATTACH_MS)
}

fn storm_pose(geom: &BoardGeom, elapsed_ms: f32) -> ScriptPose {
    let origin = geom.left_top;
    if elapsed_ms < HOLD_MS {
        return still(origin);
    }
    let t = elapsed_ms - HOLD_MS;
    if t < CURSOR_MOVE_MS {
        return lerp(origin, geom.center, t / CURSOR_MOVE_MS, CURSOR_MOVE_MS);
    }
    let return_start = CLAIM_MS - CLAIM_RETURN_MS;
    if elapsed_ms < return_start {
        return still(geom.center);
    }
    if elapsed_ms < CLAIM_MS {
        return lerp(
            geom.center,
            origin,
            (elapsed_ms - return_start) / CLAIM_RETURN_MS,
            CLAIM_RETURN_MS,
        );
    }
    still(origin)
}

fn lerp(from: (f32, f32), to: (f32, f32), u: f32, dur_ms: f32) -> ScriptPose {
    let u = u.clamp(0.0, 1.0);
    let dx = to.0 - from.0;
    let dy = to.1 - from.1;
    let dur_s = (dur_ms / 1000.0).max(0.001);
    ScriptPose {
        x: from.0 + dx * u,
        y: from.1 + dy * u,
        vx: dx / dur_s,
        vy: dy / dur_s,
        drop_once: false,
        grab: None,
    }
}

fn hold_grab(geom: &BoardGeom, elapsed_ms: f32, claim: bool) -> GrabScript {
    GrabScript {
        piece_index: geom.left_top_index,
        claim,
        release: false,
        held: Some(super::script::HeldKnot {
            x: geom.left_top.0,
            y: geom.left_top.1,
            vx: 0.0,
            vy: 0.0,
            client_time_ms: elapsed_ms.round().max(0.0) as u32,
        }),
    }
}

fn still(at: (f32, f32)) -> ScriptPose {
    ScriptPose {
        x: at.0,
        y: at.1,
        vx: 0.0,
        vy: 0.0,
        drop_once: false,
        grab: None,
    }
}
