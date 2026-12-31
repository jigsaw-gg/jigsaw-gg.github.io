use super::{attach, room_3x3, send};
use crate::proto::game::v1::{CastFixEdgeVote, UntangleVotePhase, client_envelope};

#[test]
fn declined_autostart_does_not_open_the_vote_again() {
    let mut st = room_3x3();
    let mut rx = attach(&mut st, "a");
    let _b = attach(&mut st, "b");
    super::complete_border_by_merge(&mut st, &mut rx);
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Open);
    assert!(st.fix_edge_vote.autostarted);
    assert!(st.fix_edge_vote.ballots.is_empty());
    assert!(!st.board.edge_fixed);
    send(
        &mut st,
        "b",
        client_envelope::Body::CastFixEdgeVote(CastFixEdgeVote { approve: false }),
    );
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Failed);
    assert!(!st.board.edge_fixed);

    crate::game::room::fix_edge_vote::maybe_autostart(&mut st, "a");
    crate::game::room::fix_edge_vote::start_pending_if_ready(&mut st);
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Failed);
    assert!(!st.board.edge_fixed);

    send(
        &mut st,
        "a",
        client_envelope::Body::RequestFixEdge(Default::default()),
    );
    assert_eq!(st.fix_edge_vote.phase, UntangleVotePhase::Open);
    assert!(!st.fix_edge_vote.autostarted);
    assert!(!st.board.edge_fixed);
}
