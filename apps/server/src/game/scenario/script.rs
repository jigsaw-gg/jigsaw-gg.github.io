//! Piece-box geometry and the three pointer scripts.

use crate::game::constants::MOTION_Q;
use crate::proto::game::v1::{PieceState, VisualScenario};

pub(crate) const HOLD_MS: f32 = 400.0;
pub(crate) const PACKET_LOSS_MOVE_MS: f32 = 1_400.0;
pub(crate) const SINE_MS: f32 = 3_200.0;
pub(crate) const ZIG_LEG_MS: f32 = 280.0;
/// Cursor sample leads the held sample by this much in the grab scenario.
pub(crate) const GRAB_SKEW_MS: f32 = 80.0;
pub(crate) const GRAB_MOVE_MS: f32 = 1_400.0;

#[derive(Debug, Clone, Copy)]
pub(crate) struct BoardGeom {
    pub left_top: (f32, f32),
    pub right_top: (f32, f32),
    pub left_bottom: (f32, f32),
    pub right_bottom: (f32, f32),
    pub left_middle: (f32, f32),
    pub center: (f32, f32),
    /// Piece index whose center is `left_top`.
    pub left_top_index: u32,
    /// Right end of the sine, in the same space as piece centers.
    pub travel_x: f32,
    /// Peak deviation of the sine: half the vertical piece box.
    pub amplitude: f32,
}

impl BoardGeom {
    fn degenerate() -> Self {
        Self {
            left_top: (0.0, 0.0),
            right_top: (64.0, 0.0),
            left_bottom: (0.0, 64.0),
            right_bottom: (64.0, 64.0),
            left_middle: (0.0, 32.0),
            center: (32.0, 32.0),
            left_top_index: 0,
            travel_x: 64.0,
            amplitude: 32.0,
        }
    }
}

/// Piece-center targets from the resting board. Pointers sit on the piece
/// center nearest each corner (or the left edge at mid height).
pub(crate) fn board_geom(pieces: &[PieceState], cell_w: f32, cell_h: f32) -> BoardGeom {
    if pieces.is_empty() || cell_w <= 0.0 || cell_h <= 0.0 {
        return BoardGeom::degenerate();
    }
    let mut min_x = f32::MAX;
    let mut min_y = f32::MAX;
    let mut max_x = f32::MIN;
    let mut max_y = f32::MIN;
    let mut centers: Vec<(u32, f32, f32)> = Vec::with_capacity(pieces.len());
    for piece in pieces {
        let x = piece.x_q as f32 / MOTION_Q as f32;
        let y = piece.y_q as f32 / MOTION_Q as f32;
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + cell_w);
        max_y = max_y.max(y + cell_h);
        centers.push((piece.piece_index, x + cell_w * 0.5, y + cell_h * 0.5));
    }
    let left_piece = nearest_piece(&centers, min_x, min_y);
    let left_top = (left_piece.1, left_piece.2);
    let right_top = nearest(&centers, max_x, min_y);
    let left_bottom = nearest(&centers, min_x, max_y);
    let right_bottom = nearest(&centers, max_x, max_y);
    let mid_y = (min_y + max_y) * 0.5;
    let left_middle = nearest(&centers, min_x, mid_y);
    let right_x = centers.iter().map(|p| p.1).fold(f32::MIN, f32::max);
    let span_x = (max_x - min_x).max(cell_w).max(64.0);
    let travel_x = if right_x > left_middle.0 + 1.0 {
        right_x
    } else {
        left_middle.0 + span_x
    };
    BoardGeom {
        left_top,
        right_top,
        left_bottom,
        right_bottom,
        left_middle,
        center: ((min_x + max_x) * 0.5, mid_y),
        left_top_index: left_piece.0,
        travel_x,
        amplitude: (max_y - min_y) * 0.5,
    }
}

fn nearest(points: &[(u32, f32, f32)], tx: f32, ty: f32) -> (f32, f32) {
    let piece = nearest_piece(points, tx, ty);
    (piece.1, piece.2)
}

fn nearest_piece(points: &[(u32, f32, f32)], tx: f32, ty: f32) -> (u32, f32, f32) {
    let best = points.iter().copied().min_by(|a, b| {
        let da = (a.1 - tx).hypot(a.2 - ty);
        let db = (b.1 - tx).hypot(b.2 - ty);
        da.total_cmp(&db).then(a.0.cmp(&b.0))
    });
    best.unwrap_or((0, tx, ty))
}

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
        VisualScenario::GrabSkew | VisualScenario::Unspecified => still(origin),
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
