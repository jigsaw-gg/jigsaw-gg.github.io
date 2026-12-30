use super::*;
use crate::proto::game::v1::{
    CastReleaseHoldVote, RequestReleaseHold, UntangleVotePhase, VetoReleaseHold, client_envelope,
};

fn overdue_hold(st: &mut super::super::RoomState, player_id: &str, piece: u32) {
    claim(st, player_id, piece);
    let group = st.piece(piece).unwrap().group_id;
    st.holdings.get_mut(&group).unwrap().held_since_ms -= 31_000;
}

#[test]
fn reclaim_keeps_held_since() {
    let mut st = room(false);
    let _rx = attach(&mut st, "a");
    claim(&mut st, "a", 0);
    let first = st.holdings.get(&0).unwrap().held_since_ms;
    claim(&mut st, "a", 0);
    assert_eq!(st.holdings.get(&0).unwrap().held_since_ms, first);
}

#[test]
fn release_vote_ignored_before_deadline() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    claim(&mut st, "p1", 0);
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestReleaseHold(RequestReleaseHold {
            group_id: 0,
            anchor_piece_index: 0,
        }),
    );
    assert_eq!(st.release_hold_vote.phase, UntangleVotePhase::Idle);
}

#[test]
fn overdue_holder_cannot_vote_and_creator_can_veto() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    let _c = attach(&mut st, "p3");
    overdue_hold(&mut st, "p2", 0);
    send(
        &mut st,
        "p3",
        client_envelope::Body::RequestReleaseHold(RequestReleaseHold {
            group_id: 0,
            anchor_piece_index: 0,
        }),
    );
    assert_eq!(st.release_hold_vote.phase, UntangleVotePhase::Open);
    send(
        &mut st,
        "p2",
        client_envelope::Body::CastReleaseHoldVote(CastReleaseHoldVote { approve: true }),
    );
    assert_eq!(st.release_hold_vote.phase, UntangleVotePhase::Open);
    send(
        &mut st,
        "p1",
        client_envelope::Body::VetoReleaseHold(VetoReleaseHold { approve: false }),
    );
    assert_eq!(st.release_hold_vote.phase, UntangleVotePhase::Failed);
    assert!(st.holdings.contains_key(&0));
}

#[test]
fn passing_release_vote_force_releases_the_holder() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    overdue_hold(&mut st, "p2", 0);
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestReleaseHold(RequestReleaseHold {
            group_id: 0,
            anchor_piece_index: 0,
        }),
    );
    assert_eq!(st.release_hold_vote.phase, UntangleVotePhase::Passed);
    assert!(st.holdings.is_empty());
}
