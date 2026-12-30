use super::{attach, room, send};
use crate::game::fix_edge::{assembled_edge_group, is_border_piece};
use crate::proto::game::v1::{
    CastFixEdgeVote, ClaimControl, UntangleVotePhase, VetoFixEdge, client_envelope,
};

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
    assert!(!crate::game::fix_edge::any_overlap_with_fixed(
        &st.board, st.cell_w, st.cell_h
    ));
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
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (60_000, 60_000);
    for i in 0..6 {
        let (x, y) = super::joined(origin, i, 0);
        super::place(&mut st, i, (x + 80 * i as i32, y - 40), 0, i);
    }
    super::place(&mut st, 0, origin, 0, 0);
    super::claim(&mut st, "a", 0);
    for target in 1..6 {
        let result = super::merge(&mut st, &mut rx, 0, target, origin);
        assert!(result.accepted, "{target}: {}", result.reject_reason);
    }
    super::super::untangle_anim::expire_for_test(&mut st);
    super::super::untangle_anim::sample(&mut st);
    assert!(st.board.edge_fixed);
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Passed);
}
