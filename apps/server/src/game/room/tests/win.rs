use super::*;
use crate::proto::game::v1::client_envelope;

fn assemble(st: &mut super::super::RoomState, rotation: u32) {
    for piece in &mut st.board.pieces {
        piece.group_id = 0;
        piece.rotation = rotation;
    }
}

#[test]
fn assembled_rotated_board_is_not_won() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    assemble(&mut st, 1);
    super::super::win::maybe_pronounce_win(&mut st);
    assert!(!st.won);
}

#[test]
fn rotate_to_upright_pronounces_win_and_freezes() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    assemble(&mut st, 3);
    claim(&mut st, "a", 0);
    rotate(&mut st, "a", 0, 0, 1);
    assert!(st.won);
    assert!(st.board.pieces.iter().all(|piece| piece.rotation == 0));
    assert!(st.holdings.is_empty());
    let before = st.board.clone();
    claim(&mut st, "a", 0);
    rotate(&mut st, "a", 0, 0, 1);
    assert_eq!(st.board, before);
    send(
        &mut st,
        "a",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(
        st.untangle_vote.phase,
        crate::proto::game::v1::UntangleVotePhase::Idle
    );
}
