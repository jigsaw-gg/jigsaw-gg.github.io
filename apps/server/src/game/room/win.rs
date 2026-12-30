use super::RoomState;
use super::fanout::broadcast_input;
use super::tick::force_release_player;
use crate::proto::game::v1::{GameEvent, game_event, server_envelope};

pub(super) fn board_is_won(st: &RoomState) -> bool {
    let Some(first) = st.board.pieces.first() else {
        return false;
    };
    let group_id = first.group_id;
    st.board
        .pieces
        .iter()
        .all(|piece| piece.group_id == group_id && piece.rotation % 4 == 0)
}

pub(super) fn maybe_pronounce_win(st: &mut RoomState) {
    if st.won || !board_is_won(st) {
        return;
    }
    st.won = true;
    let holders: Vec<String> = st
        .holdings
        .values()
        .map(|hold| hold.player_id.clone())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    for player_id in holders {
        force_release_player(st, &player_id, "won");
    }
    if st.release_hold_vote.phase == crate::proto::game::v1::UntangleVotePhase::Open {
        super::release_hold_vote::cancel_idle(st);
    }
    if st.fix_edge_vote.phase == crate::proto::game::v1::UntangleVotePhase::Open {
        super::fix_edge_vote::cancel_idle(st);
    }
    let event = st.server_envelope(server_envelope::Body::GameEvent(GameEvent {
        kind: game_event::Kind::GameWon as i32,
        message: "won".into(),
        released_piece_indices: Vec::new(),
        board: Some(st.board.clone()),
    }));
    broadcast_input(st, event);
}
