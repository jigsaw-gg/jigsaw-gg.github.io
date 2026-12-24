//! Live untangle motion: keep the packed layout as the target and write
//! sine-eased poses onto the board until the one-second window ends.

use std::time::{Duration, Instant};

use super::RoomState;
use crate::game::untangle::anim::{UNTANGLE_ANIM_MS, ease_in_out_sine, lerp_q};

#[derive(Clone)]
pub struct PiecePose {
    pub piece_index: u32,
    pub x_q: i32,
    pub y_q: i32,
}

pub struct UntangleAnim {
    pub started_at: Instant,
    pub from: Vec<PiecePose>,
    pub to: Vec<PiecePose>,
}

pub fn snapshot_poses(st: &RoomState) -> Vec<PiecePose> {
    st.board
        .pieces
        .iter()
        .map(|piece| PiecePose {
            piece_index: piece.piece_index,
            x_q: piece.x_q,
            y_q: piece.y_q,
        })
        .collect()
}

pub fn poses_differ(from: &[PiecePose], to: &[PiecePose]) -> bool {
    from.iter().any(|start| {
        to.iter()
            .find(|end| end.piece_index == start.piece_index)
            .is_some_and(|end| end.x_q != start.x_q || end.y_q != start.y_q)
    })
}

pub fn start(st: &mut RoomState, from: Vec<PiecePose>, to: Vec<PiecePose>) {
    st.untangle_anim = Some(UntangleAnim {
        started_at: Instant::now(),
        from,
        to,
    });
}

pub fn animating(st: &RoomState) -> bool {
    st.untangle_anim.is_some()
}

pub fn remaining_ms(st: &RoomState) -> u32 {
    let Some(anim) = &st.untangle_anim else {
        return 0;
    };
    let elapsed = anim.started_at.elapsed();
    Duration::from_millis(UNTANGLE_ANIM_MS)
        .saturating_sub(elapsed)
        .as_millis() as u32
}

/// Write the pose for "now". Returns true while the motion is still running.
pub fn sample(st: &mut RoomState) -> bool {
    let Some(anim) = st.untangle_anim.as_ref() else {
        return false;
    };
    let elapsed = anim.started_at.elapsed();
    let duration = Duration::from_millis(UNTANGLE_ANIM_MS);
    if elapsed >= duration {
        apply_poses(st, true);
        st.untangle_anim = None;
        st.bump_board_rev();
        for player in st.players.values_mut() {
            player.wants_resync = true;
        }
        super::board_gap::note_board_gap(st, "untangle", None);
        return false;
    }
    apply_poses(st, false);
    st.bump_board_rev();
    true
}

fn apply_poses(st: &mut RoomState, finished: bool) {
    let Some(anim) = st.untangle_anim.as_ref() else {
        return;
    };
    let t = if finished {
        1.0
    } else {
        let elapsed = anim.started_at.elapsed().as_secs_f32();
        ease_in_out_sine(elapsed / (UNTANGLE_ANIM_MS as f32 / 1000.0))
    };
    let from = anim.from.clone();
    let to = anim.to.clone();
    for start in &from {
        let Some(end) = to.iter().find(|pose| pose.piece_index == start.piece_index) else {
            continue;
        };
        let Some(piece) = st.piece_mut(start.piece_index) else {
            continue;
        };
        let x_q = if finished {
            end.x_q
        } else {
            lerp_q(start.x_q, end.x_q, t)
        };
        let y_q = if finished {
            end.y_q
        } else {
            lerp_q(start.y_q, end.y_q, t)
        };
        if piece.x_q == x_q && piece.y_q == y_q {
            continue;
        }
        piece.x_q = x_q;
        piece.y_q = y_q;
        piece.rev = piece.rev.wrapping_add(1);
    }
}

#[cfg(test)]
pub fn expire_for_test(st: &mut RoomState) {
    if let Some(anim) = st.untangle_anim.as_mut() {
        anim.started_at = Instant::now() - Duration::from_millis(UNTANGLE_ANIM_MS);
    }
}

#[cfg(test)]
pub fn set_elapsed_for_test(st: &mut RoomState, elapsed_ms: u64) {
    if let Some(anim) = st.untangle_anim.as_mut() {
        anim.started_at = Instant::now() - Duration::from_millis(elapsed_ms);
    }
}
