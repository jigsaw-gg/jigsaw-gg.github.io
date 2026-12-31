//! Pointer scripts for the visual scenarios. Board geometry lives in `geom`.

use crate::proto::game::v1::VisualScenario;

mod geom;

pub(crate) use geom::{BoardGeom, board_geom};

pub(crate) const HOLD_MS: f32 = 400.0;
pub(crate) const PACKET_LOSS_MOVE_MS: f32 = 1_400.0;
pub(crate) const SINE_MS: f32 = 3_200.0;
pub(crate) const ZIG_LEG_MS: f32 = 280.0;
/// Cursor sample leads the held sample by this much in the grab scenario.
pub(crate) const GRAB_SKEW_MS: f32 = 80.0;
pub(crate) const GRAB_MOVE_MS: f32 = 1_400.0;

#[derive(Debug, Clone, Copy)]
pub(crate) struct ScriptPose {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    /// First time this is true, the room must not send that pose.
    pub drop_once: bool,
    /// Grab scenario only. Other scripts leave this empty.
    pub grab: Option<GrabScript>,
}

/// Claim, lagged held sample, and release for `VISUAL_SCENARIO_GRAB_SKEW`.
#[derive(Debug, Clone, Copy)]
pub(crate) struct GrabScript {
    pub piece_index: u32,
    /// True until the piece is released. The driver sends the claim once.
    pub claim: bool,
    pub release: bool,
    /// Absent while the cursor waits on the piece, before the drag.
    pub held: Option<HeldKnot>,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct HeldKnot {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub client_time_ms: u32,
}

pub(crate) fn script(kind: VisualScenario, geom: &BoardGeom, elapsed_ms: f32) -> ScriptPose {
    if kind == VisualScenario::GrabSkew {
        return grab_skew(geom, elapsed_ms);
    }
    let origin = match kind {
        VisualScenario::SinReconstruct => geom.left_middle,
        _ => geom.left_top,
    };
    if elapsed_ms < HOLD_MS {
        return still(origin);
    }
    let t = elapsed_ms - HOLD_MS;
    match kind {
        VisualScenario::PacketLossFinalRest => packet_loss(geom, origin, t),
        VisualScenario::SinReconstruct => sine(geom, origin, t),
        VisualScenario::ZigZag => zig_zag(geom, t),
        VisualScenario::GrabSkew
        | VisualScenario::ReconnectStorm
        | VisualScenario::SabotageWebtransport
        | VisualScenario::ServerSilence
        | VisualScenario::SilenceHaul
        | VisualScenario::ReleaseHold
        | VisualScenario::Unspecified => still(origin),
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

fn packet_loss(geom: &BoardGeom, origin: (f32, f32), t_ms: f32) -> ScriptPose {
    let dx = geom.center.0 - origin.0;
    let dy = geom.center.1 - origin.1;
    if t_ms >= PACKET_LOSS_MOVE_MS {
        return ScriptPose {
            x: geom.center.0,
            y: geom.center.1,
            vx: 0.0,
            vy: 0.0,
            drop_once: true,
            grab: None,
        };
    }
    let dur_s = (PACKET_LOSS_MOVE_MS / 1000.0).max(0.001);
    let u = (t_ms / PACKET_LOSS_MOVE_MS).clamp(0.0, 1.0);
    ScriptPose {
        x: origin.0 + dx * u,
        y: origin.1 + dy * u,
        vx: dx / dur_s,
        vy: dy / dur_s,
        drop_once: false,
        grab: None,
    }
}

fn sine(geom: &BoardGeom, origin: (f32, f32), t_ms: f32) -> ScriptPose {
    let dx = geom.travel_x - origin.0;
    if t_ms >= SINE_MS {
        return still((geom.travel_x, origin.1));
    }
    let dur_s = (SINE_MS / 1000.0).max(0.001);
    let u = (t_ms / SINE_MS).clamp(0.0, 1.0);
    let angle = std::f32::consts::TAU * u;
    ScriptPose {
        x: origin.0 + dx * u,
        y: origin.1 + geom.amplitude * angle.sin(),
        vx: dx / dur_s,
        vy: geom.amplitude * std::f32::consts::TAU * angle.cos() / dur_s,
        drop_once: false,
        grab: None,
    }
}

fn zig_zag(geom: &BoardGeom, t_ms: f32) -> ScriptPose {
    let pts = [
        geom.left_top,
        geom.right_top,
        geom.left_bottom,
        geom.right_bottom,
    ];
    let leg_ms = ZIG_LEG_MS.max(1.0);
    let leg_f = t_ms / leg_ms;
    let leg = (leg_f.floor() % 4.0) as usize;
    let u = (leg_f - leg_f.floor()).clamp(0.0, 1.0);
    let from = pts[leg];
    let to = pts[(leg + 1) % 4];
    let dur_s = leg_ms / 1000.0;
    ScriptPose {
        x: from.0 + (to.0 - from.0) * u,
        y: from.1 + (to.1 - from.1) * u,
        vx: (to.0 - from.0) / dur_s,
        vy: (to.1 - from.1) / dur_s,
        drop_once: false,
        grab: None,
    }
}

struct Point {
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
}

/// Cursor or held position along left-top → center. Before the move and after
/// it, the point sits still.
fn grab_point(geom: &BoardGeom, elapsed_ms: f32) -> Point {
    let origin = geom.left_top;
    let dest = geom.center;
    let travel = elapsed_ms - HOLD_MS;
    if travel <= 0.0 || travel >= GRAB_MOVE_MS {
        let at = if travel >= GRAB_MOVE_MS { dest } else { origin };
        return Point {
            x: at.0,
            y: at.1,
            vx: 0.0,
            vy: 0.0,
        };
    }
    let u = travel / GRAB_MOVE_MS;
    let dx = dest.0 - origin.0;
    let dy = dest.1 - origin.1;
    let dur_s = (GRAB_MOVE_MS / 1000.0).max(0.001);
    Point {
        x: origin.0 + dx * u,
        y: origin.1 + dy * u,
        vx: dx / dur_s,
        vy: dy / dur_s,
    }
}

fn grab_skew(geom: &BoardGeom, elapsed_ms: f32) -> ScriptPose {
    let cursor = grab_point(geom, elapsed_ms);
    let release_at = HOLD_MS + GRAB_MOVE_MS + GRAB_SKEW_MS;
    let release = elapsed_ms >= release_at;
    let held_elapsed = (elapsed_ms - GRAB_SKEW_MS).max(0.0);
    let held_at = grab_point(geom, held_elapsed);
    // The first held sample is after the cursor has left the piece, so the
    // two poses on that tick are not the same instant.
    let held = if elapsed_ms > HOLD_MS {
        Some(HeldKnot {
            x: held_at.x,
            y: held_at.y,
            vx: held_at.vx,
            vy: held_at.vy,
            client_time_ms: held_elapsed.round().max(0.0) as u32,
        })
    } else {
        None
    };
    ScriptPose {
        x: cursor.x,
        y: cursor.y,
        vx: cursor.vx,
        vy: cursor.vy,
        drop_once: false,
        grab: Some(GrabScript {
            piece_index: geom.left_top_index,
            claim: !release,
            release,
            held,
        }),
    }
}
