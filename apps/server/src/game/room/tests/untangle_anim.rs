use super::{attach, claim, room, send};
use crate::proto::game::v1::{UntangleVotePhase, client_envelope};

fn board_poses(st: &super::super::RoomState) -> Vec<(u32, i32, i32)> {
    st.board
        .pieces
        .iter()
        .map(|p| (p.piece_index, p.x_q, p.y_q))
        .collect()
}

#[test]
fn solo_request_starts_untangle_motion() {
    use super::super::tick::tick_once;

    let mut st = room(false);
    let _rx = attach(&mut st, "p1");
    let before = board_poses(&st);
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Passed);
    assert!(st.untangle_anim.is_some());
    assert_eq!(board_poses(&st), before);
    super::super::untangle_anim::expire_for_test(&mut st);
    tick_once(&mut st);
    assert!(st.untangle_anim.is_none());
    assert_ne!(board_poses(&st), before);
}

#[test]
fn untangle_motion_eases_through_the_middle() {
    use super::super::tick::tick_once;

    let mut st = room(false);
    let _rx = attach(&mut st, "p1");
    let before = board_poses(&st);
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    super::super::untangle_anim::set_elapsed_for_test(&mut st, 500);
    tick_once(&mut st);
    let mid = board_poses(&st);
    assert_ne!(mid, before);
    super::super::untangle_anim::expire_for_test(&mut st);
    tick_once(&mut st);
    let after = board_poses(&st);
    assert_ne!(after, mid);
    for (start, ((_, mx, my), (_, ax, ay))) in before.iter().zip(mid.iter().zip(after.iter())) {
        let (_, sx, sy) = start;
        let mid_dx = (mx - sx).unsigned_abs();
        let end_dx = (ax - sx).unsigned_abs();
        let mid_dy = (my - sy).unsigned_abs();
        let end_dy = (ay - sy).unsigned_abs();
        assert!(mid_dx <= end_dx);
        assert!(mid_dy <= end_dy);
    }
}

#[test]
fn claims_are_denied_while_untangle_is_moving() {
    let mut st = room(false);
    let mut rx = attach(&mut st, "p1");
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert!(st.untangle_anim.is_some());
    claim(&mut st, "p1", 0);
    assert!(st.holdings_proto().is_empty());
    let mut denied = false;
    while let Ok(frame) = rx.try_recv() {
        if let Some(crate::proto::game::v1::stream_frame::Body::Server(env)) = frame.body
            && let Some(crate::proto::game::v1::server_envelope::Body::ClaimResult(result)) =
                env.body
        {
            denied = !result.accepted;
        }
    }
    assert!(denied);
}
