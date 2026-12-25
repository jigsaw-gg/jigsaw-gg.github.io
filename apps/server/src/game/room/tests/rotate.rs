use super::*;
use crate::game::rotation::turn_offset;

#[test]
fn rotate_ignored_without_rotation_mode() {
    let mut st = room(false);
    let _rx = attach(&mut st, "a");
    claim(&mut st, "a", 0);
    let before = st.board.clone();
    rotate(&mut st, "a", 0, 0, 1);
    assert_eq!(st.board, before);
}

#[test]
fn rotate_ignored_for_non_holder_and_zero_turns() {
    let mut st = room(true);
    let _ra = attach(&mut st, "a");
    let _rb = attach(&mut st, "b");
    claim(&mut st, "a", 0);
    let before = st.board.clone();
    rotate(&mut st, "b", 0, 0, 1);
    rotate(&mut st, "b", 1, 1, 1);
    rotate(&mut st, "a", 0, 0, 4);
    rotate(&mut st, "a", 1, 1, 1);
    assert_eq!(st.board, before);
}

#[test]
fn rotate_wraps_in_both_directions() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    claim(&mut st, "a", 4);
    let start = pos(&st, 4);
    for (turns, expected) in [(1, [1, 2, 3, 0]), (3, [3, 2, 1, 0])] {
        for want in expected {
            let board_rev = st.board.board_rev;
            let rev = st.piece(4).unwrap().rev;
            rotate(&mut st, "a", 4, 4, turns);
            let p = st.piece(4).unwrap();
            assert_eq!(p.rotation, want);
            assert_eq!((p.x_q, p.y_q), start);
            assert_eq!(p.rev, rev + 1);
            assert_eq!(st.board.board_rev, board_rev + 1);
        }
    }
}

#[test]
fn rotate_uses_pivot_piece_when_group_id_is_stale() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    place(&mut st, 0, origin, 0, 0);
    place(&mut st, 1, joined(origin, 1, 0), 0, 0);
    claim(&mut st, "a", 0);

    let pivot = pos(&st, 1);
    rotate(&mut st, "a", 1, 1, 1);
    assert_eq!(pos(&st, 1), pivot);
    let (ox, oy) = turn_offset(-CELL_W_Q, 0, 1);
    assert_eq!(pos(&st, 0), (pivot.0 + ox, pivot.1 + oy));
    assert_eq!(st.piece(0).unwrap().rotation, 1);
    assert_eq!(st.piece(1).unwrap().rotation, 1);

    let holdings = st.holdings_proto();
    assert_eq!(holdings.len(), 1);
    assert_eq!(holdings[0].anchor_piece_index, 1);
    assert_eq!(holdings[0].rotation, 1);
}

#[test]
fn rotate_falls_back_to_held_group_id() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    place(&mut st, 0, origin, 0, 0);
    place(&mut st, 1, joined(origin, 1, 0), 0, 0);
    claim(&mut st, "a", 0);

    rotate(&mut st, "a", 99, 0, 3);
    assert_eq!(pos(&st, 0), origin);
    assert_eq!(pos(&st, 1), joined(origin, 1, 3));
    assert_eq!(st.holdings_proto()[0].rotation, 3);
}

#[test]
fn held_group_reports_its_own_rotation() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    st.piece_mut(1).unwrap().rotation = 2;
    claim(&mut st, "a", 0);
    // MoveHeld can name an anchor outside the held group.
    st.holdings.get_mut(&0).unwrap().anchor_piece_index = 1;
    assert_eq!(st.holdings_proto()[0].rotation, 0);
}
