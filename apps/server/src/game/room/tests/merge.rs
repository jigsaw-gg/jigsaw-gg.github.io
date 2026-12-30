use std::collections::HashSet;

use super::*;
use crate::game::rotation::turn_offset;
use crate::proto::game::v1::MergeGroups;

#[test]
fn merge_accepts_turned_offset_within_threshold() {
    for rotation in 0..4 {
        let mut st = room(true);
        let mut rx = attach(&mut st, "a");
        let origin = (40_000, 40_000);
        place(&mut st, 0, origin, rotation, 0);
        let (tx, ty) = joined(origin, 1, rotation);
        place(&mut st, 1, (tx + 300, ty - 200), rotation, 1);
        claim(&mut st, "a", 0);

        let result = merge(&mut st, &mut rx, 0, 1, origin);
        assert!(
            result.accepted,
            "rotation {rotation}: {}",
            result.reject_reason
        );
        assert_eq!(result.resulting_group_id, 0);
        for i in [0, 1] {
            let p = st.piece(i).unwrap();
            assert_eq!((p.group_id, p.rotation), (0, rotation));
            assert_eq!(p.connected_by_player_id, "a");
        }
        assert_eq!(st.players["a"].connections, 1);
    }
}

#[test]
fn merge_rejects_outside_threshold_and_leaves_board() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    place(&mut st, 0, origin, 1, 0);
    // Upright layout, which is not joined at rotation 1.
    place(&mut st, 1, joined(origin, 1, 0), 1, 1);
    claim(&mut st, "a", 0);
    let before = st.board.clone();

    let result = merge(&mut st, &mut rx, 0, 1, (origin.0 + 40, origin.1));
    assert!(!result.accepted);
    assert_eq!(result.reject_reason, "snap geometry rejected");
    assert_eq!(st.board, before);
}

#[test]
fn merge_rejects_mismatched_rotation_and_leaves_board() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    place(&mut st, 0, origin, 1, 0);
    place(&mut st, 1, joined(origin, 1, 1), 2, 1);
    claim(&mut st, "a", 0);
    let before = st.board.clone();

    let result = merge(&mut st, &mut rx, 0, 1, (origin.0 + 40, origin.1));
    assert!(!result.accepted);
    assert_eq!(result.reject_reason, "rotation mismatch");
    assert_eq!(st.board, before);
}

#[test]
fn merge_rejects_unlisted_member_with_other_rotation() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    // Group 0 (pieces 0 and 3) is turned differently from pieces 4 and 5.
    place(&mut st, 0, origin, 2, 0);
    place(&mut st, 3, joined(origin, 3, 2), 2, 0);
    let held = (90_000, 90_000);
    place(&mut st, 4, held, 1, 4);
    let (ox, oy) = turn_offset(CELL_W_Q, 0, 1);
    place(&mut st, 5, (held.0 + ox, held.1 + oy), 1, 5);
    claim(&mut st, "a", 4);
    let before = st.board.clone();

    // The lists name only pieces that match; the target group does not.
    let request = MergeGroups {
        moving_group_id: 4,
        target_group_id: 0,
        moving_member_indices: vec![4],
        target_member_indices: vec![5],
        moving_anchor_x_q: held.0,
        moving_anchor_y_q: held.1,
        client_merge_id: 7,
    };
    let result = send_merge(&mut st, &mut rx, request);
    assert!(!result.accepted);
    assert_eq!(result.reject_reason, "rotation mismatch");
    assert_eq!(st.board, before);
}

#[test]
fn merge_held_by_non_representative_piece_keeps_anchor() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (20_000, 20_000);
    place(&mut st, 0, origin, 1, 0);
    place(&mut st, 1, joined(origin, 1, 1), 1, 0);
    place(&mut st, 2, (90_000, 90_000), 1, 2);
    claim(&mut st, "a", 1);

    // The client drags piece 1 to where it joins piece 2.
    let (ox, oy) = turn_offset(CELL_W_Q, 0, 1);
    let anchor_q = (90_000 - ox, 90_000 - oy);
    let result = merge(&mut st, &mut rx, 0, 2, anchor_q);
    assert!(result.accepted, "{}", result.reject_reason);
    assert_eq!(result.member_piece_indices, vec![0, 1, 2]);
    assert_eq!(st.players["a"].connections, 1);
    assert_eq!(pos(&st, 1), anchor_q);
    assert_eq!(pos(&st, 0), (anchor_q.0 - ox, anchor_q.1 - oy));

    let holdings = st.holdings_proto();
    assert_eq!(holdings.len(), 1);
    assert_eq!(holdings[0].group_id, 0);
    assert_eq!(holdings[0].anchor_piece_index, 1);

    // The client still names the merged group by its own id.
    rotate(&mut st, "a", 1, 2, 1);
    assert_eq!(pos(&st, 1), anchor_q);
    assert!((0..3).all(|i| st.piece(i).unwrap().rotation == 2));
}

#[test]
fn merge_after_commit_of_same_groups_asks_for_retry() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    place(&mut st, 0, origin, 0, 0);
    let (tx, ty) = joined(origin, 1, 0);
    place(&mut st, 1, (tx + 300, ty - 200), 0, 1);
    claim(&mut st, "a", 0);

    let first = merge(&mut st, &mut rx, 0, 1, origin);
    assert!(first.accepted, "{}", first.reject_reason);
    let committed = st.board.clone();

    // The client still names the two groups from before the first commit,
    // and a shift this large would move the pieces if it were applied.
    let again = MergeGroups {
        moving_group_id: 0,
        target_group_id: 1,
        moving_member_indices: vec![0],
        target_member_indices: vec![1],
        moving_anchor_x_q: origin.0 + 8_000,
        moving_anchor_y_q: origin.1 + 8_000,
        client_merge_id: 8,
    };
    let result = send_merge(&mut st, &mut rx, again);
    assert!(!result.accepted);
    assert_eq!(result.reject_reason, "retry in 100 ms");
    assert_eq!(st.board, committed);
}

#[test]
fn repeated_merge_id_does_not_move_pieces_again() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    place(&mut st, 0, origin, 0, 0);
    let (tx, ty) = joined(origin, 1, 0);
    place(&mut st, 1, (tx + 300, ty - 200), 0, 1);
    claim(&mut st, "a", 0);

    let first = merge(&mut st, &mut rx, 0, 1, origin);
    assert!(first.accepted, "{}", first.reject_reason);
    let committed = st.board.clone();

    let replay = MergeGroups {
        moving_group_id: 0,
        target_group_id: 1,
        moving_anchor_x_q: origin.0 + 8_000,
        moving_anchor_y_q: origin.1 + 8_000,
        client_merge_id: 7,
        ..Default::default()
    };
    let result = send_merge(&mut st, &mut rx, replay);
    assert!(result.accepted, "{}", result.reject_reason);
    assert_eq!(result.resulting_group_id, 0);
    assert_eq!(st.board, committed);
}

#[test]
fn merged_group_keeps_one_rotation() {
    let mut st = room(true);
    let mut rx = attach(&mut st, "a");
    let origin = (60_000, 60_000);
    for i in 0..6 {
        let (x, y) = joined(origin, i, 3);
        place(&mut st, i, (x + 100 * i as i32, y - 50), 3, i);
    }
    place(&mut st, 0, origin, 3, 0);
    claim(&mut st, "a", 0);
    // Keep one piece free: a finished 3×2 board is also a finished border,
    // and the solo fix-edge vote would rotate the group upright.
    for target in 1..5 {
        let result = merge(&mut st, &mut rx, 0, target, origin);
        assert!(result.accepted, "{target}: {}", result.reject_reason);
    }
    let joined: HashSet<u32> = st
        .board
        .pieces
        .iter()
        .filter(|piece| piece.piece_index != 5)
        .map(|piece| piece.group_id)
        .collect();
    let rotations: HashSet<u32> = st
        .board
        .pieces
        .iter()
        .filter(|piece| piece.piece_index != 5)
        .map(|piece| piece.rotation)
        .collect();
    assert_eq!(joined.len(), 1);
    assert_eq!(rotations, HashSet::from([3]));
    assert!(!st.board.edge_fixed);
}
