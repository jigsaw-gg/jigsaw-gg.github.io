use super::{attach, claim, merge, place, pos, room, send};
use crate::game::constants::MOTION_Q;
use crate::game::fix_edge::{assembled_edge_group, is_border_piece};
use crate::game::room::RoomState;
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{
    CastFixEdgeVote, ClaimControl, MotionSample, MoveHeld, PuzzleSetup, UntangleVotePhase,
    VetoFixEdge, client_envelope,
};

fn room_3x3() -> RoomState {
    let setup = PuzzleSetup {
        image_url: "https://example.test/p.png".into(),
        image_width: 600,
        image_height: 600,
        piece_count: 9,
        seed: 3,
        rotation_enabled: false,
    };
    let mut st = RoomState::new(
        "g".into(),
        setup,
        3,
        3,
        100,
        SyncProfile::Repaired,
        true,
        0,
        "p1".into(),
    );
    for piece in &mut st.board.pieces {
        piece.rotation = 0;
    }
    st
}

fn assemble_edge(st: &mut crate::game::room::RoomState) {
    let cols = st.cols;
    let rows = st.rows;
    for piece in &mut st.board.pieces {
        if is_border_piece(piece.piece_index, cols, rows) {
            piece.group_id = 0;
        }
    }
    assert_eq!(assembled_edge_group(&st.board, cols, rows), Some(0));
}

/// Join the 3x3 border and leave the center piece loose, so the room is not won.
fn complete_border_by_merge(
    st: &mut RoomState,
    rx: &mut tokio::sync::mpsc::UnboundedReceiver<crate::proto::game::v1::StreamFrame>,
) {
    let origin = (60_000, 60_000);
    let cell = 200 * MOTION_Q;
    for index in 0..9 {
        let col = (index % 3) as i32;
        let row = (index / 3) as i32;
        let joined = (origin.0 + col * cell, origin.1 + row * cell);
        if is_border_piece(index, 3, 3) {
            place(
                st,
                index,
                (joined.0 + 80 * index as i32, joined.1 - 40),
                0,
                index,
            );
        } else {
            place(st, index, (joined.0, joined.1 + 8 * cell), 0, index);
        }
    }
    place(st, 0, origin, 0, 0);
    claim(st, "a", 0);
    for target in [1_u32, 2, 3, 5, 6, 7, 8] {
        let result = merge(st, rx, 0, target, origin);
        assert!(result.accepted, "{target}: {}", result.reject_reason);
    }
    assert_eq!(assembled_edge_group(&st.board, st.cols, st.rows), Some(0));
    assert!(!st.won);
}

#[test]
fn solo_yes_seats_and_locks_the_assembled_edge() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    assemble_edge(&mut st);
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestFixEdge(Default::default()),
    );
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Passed);
    assert!(st.board.edge_fixed);
    super::super::untangle_anim::expire_for_test(&mut st);
    super::super::untangle_anim::sample(&mut st);
    assert!(st.board.edge_fixed);
}

#[test]
fn two_players_need_both_yes_votes_at_eighty_percent() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    assemble_edge(&mut st);
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestFixEdge(Default::default()),
    );
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Open);
    assert!(!st.fix_edge_vote.autostarted);
    assert_eq!(st.fix_edge_vote.ballots.get("p2"), Some(&true));
    send(
        &mut st,
        "p1",
        client_envelope::Body::CastFixEdgeVote(CastFixEdgeVote { approve: true }),
    );
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Passed);
    assert!(st.board.edge_fixed);
}

#[test]
fn declined_vote_leaves_the_edge_movable() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    assemble_edge(&mut st);
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestFixEdge(Default::default()),
    );
    send(
        &mut st,
        "p1",
        client_envelope::Body::VetoFixEdge(VetoFixEdge { approve: false }),
    );
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Failed);
    assert!(!st.board.edge_fixed);
}

#[test]
fn locked_edge_cannot_be_claimed() {
    let mut st = room(false);
    let mut input = attach(&mut st, "p1");
    assemble_edge(&mut st);
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestFixEdge(Default::default()),
    );
    super::super::untangle_anim::expire_for_test(&mut st);
    super::super::untangle_anim::sample(&mut st);
    send(
        &mut st,
        "p1",
        client_envelope::Body::Claim(ClaimControl {
            piece_indices: vec![0],
            anchor_piece_index: 0,
            client_claim_id: 1,
        }),
    );
    let mut denied = false;
    while let Ok(frame) = input.try_recv() {
        if let Some(crate::proto::game::v1::stream_frame::Body::Server(env)) = frame.body
            && let Some(crate::proto::game::v1::server_envelope::Body::ClaimResult(result)) =
                env.body
        {
            denied = !result.accepted;
        }
    }
    assert!(denied);
    assert!(st.holdings.is_empty());
}

#[test]
fn completing_the_border_autostarts_the_solo_vote() {
    let mut st = room_3x3();
    let mut rx = attach(&mut st, "a");
    complete_border_by_merge(&mut st, &mut rx);
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Open);
    assert!(st.fix_edge_vote.autostarted);
    assert!(st.fix_edge_vote.ballots.is_empty());
    assert!(!st.board.edge_fixed);
    send(
        &mut st,
        "a",
        client_envelope::Body::CastFixEdgeVote(CastFixEdgeVote { approve: true }),
    );
    super::super::untangle_anim::expire_for_test(&mut st);
    super::super::untangle_anim::sample(&mut st);
    assert!(st.board.edge_fixed);
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Passed);
    assert!(!st.won);
}

#[path = "fix_edge_autostart.rs"]
mod autostart;

#[test]
fn joining_the_fixed_edge_does_not_move_it() {
    let mut st = room_3x3();
    let mut rx = attach(&mut st, "a");
    assemble_edge(&mut st);
    send(
        &mut st,
        "a",
        client_envelope::Body::RequestFixEdge(Default::default()),
    );
    super::super::untangle_anim::expire_for_test(&mut st);
    super::super::untangle_anim::sample(&mut st);
    assert!(st.board.edge_fixed);

    let fixed: Vec<(u32, i32, i32)> = st
        .board
        .pieces
        .iter()
        .filter(|piece| is_border_piece(piece.piece_index, st.cols, st.rows))
        .map(|piece| (piece.piece_index, piece.x_q, piece.y_q))
        .collect();
    let neighbor = pos(&st, 5);
    let cell = 200 * MOTION_Q;
    let snap = (neighbor.0 - cell, neighbor.1);
    place(&mut st, 4, snap, 0, 4);
    claim(&mut st, "a", 4);
    // The last drag sample is a little off the snap pose. Releasing the
    // joined group must not slide the locked edge by that remainder.
    send(
        &mut st,
        "a",
        client_envelope::Body::MoveHeld(MoveHeld {
            anchor_piece_index: 4,
            group_id: 4,
            member_piece_indices: vec![4],
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: snap.0 + 40,
                y_q: snap.1 - 24,
                ..Default::default()
            }),
        }),
    );
    let result = merge(&mut st, &mut rx, 4, 0, snap);
    assert!(result.accepted, "{}", result.reject_reason);
    assert!(st.board.edge_fixed);
    for (index, x_q, y_q) in fixed {
        assert_eq!(pos(&st, index), (x_q, y_q), "fixed piece {index} moved");
    }
    assert_eq!(pos(&st, 4), snap);
    assert_eq!(st.piece(4).unwrap().group_id, st.board.edge_group_id);
}
