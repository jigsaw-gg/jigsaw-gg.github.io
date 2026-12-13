//! Fingerprint of a broadcast pose, and the diff against what a recipient has.

use std::collections::{HashMap, HashSet};

use crate::proto::game::v1::{MotionSample, PlayerPose};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct PoseFp {
    cursor_hide: bool,
    cursor_stale: bool,
    cursor: [i32; 4],
    held_hide: bool,
    held_stale: bool,
    held: [i32; 4],
    anchor: u32,
    group: u32,
    members: Vec<u32>,
}

/// Poses whose fingerprint changed, plus a one-shot hide for players who left.
pub(super) fn take_changes(
    known: &mut HashMap<String, PoseFp>,
    poses: &[PlayerPose],
) -> Vec<PlayerPose> {
    let mut seen = HashSet::new();
    let mut changed = Vec::new();
    for pose in poses {
        seen.insert(pose.player_id.clone());
        let fp = pose_fp(pose);
        if known.get(&pose.player_id) == Some(&fp) {
            continue;
        }
        known.insert(pose.player_id.clone(), fp);
        changed.push(pose.clone());
    }
    let gone: Vec<String> = known
        .keys()
        .filter(|id| !seen.contains(*id))
        .cloned()
        .collect();
    for id in gone {
        known.remove(&id);
        changed.push(hidden_pose(id));
    }
    changed
}

fn pose_fp(pose: &PlayerPose) -> PoseFp {
    let (cursor_hide, cursor) = motion_fp(pose.cursor.as_ref());
    let (held_hide, held) = motion_fp(pose.held.as_ref());
    PoseFp {
        cursor_hide,
        cursor_stale: pose.cursor_motion_stale,
        cursor,
        held_hide,
        held_stale: pose.held_motion_stale,
        held,
        anchor: pose.held_anchor_piece_index,
        group: pose.held_group_id,
        members: pose.held_member_indices.clone(),
    }
}

fn motion_fp(sample: Option<&MotionSample>) -> (bool, [i32; 4]) {
    let Some(sample) = sample else {
        return (true, [0; 4]);
    };
    (
        sample.hide,
        [sample.x_q, sample.y_q, sample.vx_q, sample.vy_q],
    )
}

fn hidden_pose(player_id: String) -> PlayerPose {
    let hide = MotionSample {
        hide: true,
        ..Default::default()
    };
    PlayerPose {
        player_id,
        cursor: Some(hide),
        held: Some(hide),
        ..Default::default()
    }
}
