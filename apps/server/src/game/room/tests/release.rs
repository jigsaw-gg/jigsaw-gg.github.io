use super::*;

fn joined_pair(st: &mut super::super::RoomState, origin: (i32, i32), rotation: u32) {
    place(st, 0, origin, rotation, 0);
    place(st, 1, joined(origin, 1, rotation), rotation, 0);
}

#[test]
fn release_keeps_poses_that_still_match_rotation() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    joined_pair(&mut st, origin, 0);
    claim(&mut st, "a", 0);
    rotate(&mut st, "a", 0, 0, 1);

    let after_rotate_0 = pos(&st, 0);
    let after_rotate_1 = pos(&st, 1);
    let moved_0 = (after_rotate_0.0 + 640, after_rotate_0.1 + 320);
    let moved_1 = (after_rotate_1.0 + 640, after_rotate_1.1 + 320);
    release(
        &mut st,
        "a",
        vec![(0, moved_0.0, moved_0.1), (1, moved_1.0, moved_1.1)],
    );

    assert_eq!(pos(&st, 0), moved_0);
    assert_eq!(pos(&st, 1), moved_1);
    assert_eq!(st.piece(0).unwrap().rotation, 1);
    assert!(st.holdings.is_empty());
}

#[test]
fn release_drops_poses_from_an_older_quarter_turn() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    joined_pair(&mut st, origin, 0);
    claim(&mut st, "a", 0);
    rotate(&mut st, "a", 0, 0, 1);

    let kept_0 = pos(&st, 0);
    let kept_1 = pos(&st, 1);
    let rev_0 = st.piece(0).unwrap().rev;
    // Same resting layout the pair had before the turn.
    release(
        &mut st,
        "a",
        vec![
            (0, origin.0, origin.1),
            (1, joined(origin, 1, 0).0, joined(origin, 1, 0).1),
        ],
    );

    assert_eq!(pos(&st, 0), kept_0);
    assert_eq!(pos(&st, 1), kept_1);
    assert_eq!(st.piece(0).unwrap().rotation, 1);
    assert_eq!(st.piece(0).unwrap().rev, rev_0 + 1);
    assert!(st.holdings.is_empty());
}

#[test]
fn release_can_move_a_group_that_already_has_a_hole() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    joined_pair(&mut st, origin, 1);
    // Tear the pair by one full cell, then hold and slide both pieces.
    place(
        &mut st,
        1,
        (joined(origin, 1, 1).0 + CELL_W_Q, joined(origin, 1, 1).1),
        1,
        0,
    );
    claim(&mut st, "a", 0);

    let torn_0 = pos(&st, 0);
    let torn_1 = pos(&st, 1);
    let moved_0 = (torn_0.0 + 320, torn_0.1);
    let moved_1 = (torn_1.0 + 320, torn_1.1);
    release(
        &mut st,
        "a",
        vec![(0, moved_0.0, moved_0.1), (1, moved_1.0, moved_1.1)],
    );

    assert_eq!(pos(&st, 0), moved_0);
    assert_eq!(pos(&st, 1), moved_1);
    assert!(st.holdings.is_empty());
}

#[test]
fn release_rejects_a_drop_that_widens_an_existing_hole() {
    let mut st = room(true);
    let _rx = attach(&mut st, "a");
    let origin = (40_000, 40_000);
    joined_pair(&mut st, origin, 1);
    place(
        &mut st,
        1,
        (joined(origin, 1, 1).0 + CELL_W_Q, joined(origin, 1, 1).1),
        1,
        0,
    );
    claim(&mut st, "a", 0);

    let kept_0 = pos(&st, 0);
    let kept_1 = pos(&st, 1);
    release(
        &mut st,
        "a",
        vec![(0, kept_0.0, kept_0.1), (1, kept_1.0 + CELL_W_Q, kept_1.1)],
    );

    assert_eq!(pos(&st, 0), kept_0);
    assert_eq!(pos(&st, 1), kept_1);
    assert!(st.holdings.is_empty());
}
