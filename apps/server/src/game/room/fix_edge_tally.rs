use super::RoomState;
use super::fanout::broadcast_world;
use super::tick::force_release_player;
use super::untangle_tally::{eligible_ids as shared_eligible, yes_needed};
use crate::game::fix_edge::{
    assembled_edge_group, refresh_fixed_group, seat_assembled_edge, separate_from_fixed_except,
};
use crate::proto::game::v1::{
    FixEdgeVoteUpdate, GameEvent, UntangleVoteBallot, UntangleVoteChoice, UntangleVotePhase,
    UntangleVoteResolution, UntangleVoter, game_event, server_envelope,
};

pub fn eligible_ids(st: &RoomState) -> Vec<String> {
    shared_eligible(st)
}

fn yes_count(st: &RoomState, eligible: &[String]) -> u32 {
    eligible
        .iter()
        .filter(|id| st.fix_edge_vote.ballots.get(*id) == Some(&true))
        .count() as u32
}

fn no_count(st: &RoomState, eligible: &[String]) -> u32 {
    eligible
        .iter()
        .filter(|id| st.fix_edge_vote.ballots.get(*id) == Some(&false))
        .count() as u32
}

pub fn vote_update(st: &RoomState) -> FixEdgeVoteUpdate {
    let eligible = eligible_ids(st);
    let mut ballots: Vec<UntangleVoteBallot> = st
        .fix_edge_vote
        .ballots
        .iter()
        .map(|(player_id, approve)| UntangleVoteBallot {
            player_id: player_id.clone(),
            approve: *approve,
        })
        .collect();
    ballots.sort_by(|a, b| a.player_id.cmp(&b.player_id));
    let voters = eligible
        .iter()
        .map(|player_id| {
            let choice = match st.fix_edge_vote.ballots.get(player_id) {
                Some(true) => UntangleVoteChoice::Yes,
                Some(false) => UntangleVoteChoice::No,
                None => UntangleVoteChoice::Unspecified,
            };
            UntangleVoter {
                player_id: player_id.clone(),
                display_name: st
                    .players
                    .get(player_id)
                    .map(|player| player.display_name.clone())
                    .unwrap_or_default(),
                choice: choice as i32,
            }
        })
        .collect();
    FixEdgeVoteUpdate {
        phase: st.fix_edge_vote.phase as i32,
        request_id: st.fix_edge_vote.request_id.clone(),
        initiator_player_id: st.fix_edge_vote.initiator_player_id.clone(),
        ballots,
        voters,
        eligible_count: eligible.len() as u32,
        yes_needed: yes_needed(eligible.len() as u32, st.untangle_config.approval_percent),
        config: Some(st.untangle_config),
        creator_player_id: st.creator_player_id.clone(),
        deadline_ms: st.fix_edge_vote.deadline_ms,
        resolution: st.fix_edge_vote.resolution as i32,
    }
}

pub fn broadcast_vote(st: &mut RoomState) {
    let env = st.server_envelope(server_envelope::Body::FixEdgeVote(vote_update(st)));
    let frame = crate::proto::game::v1::StreamFrame {
        stream: crate::proto::game::v1::StreamKind::World as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    };
    broadcast_world(st, frame);
}

pub fn apply_fix_edge(st: &mut RoomState) {
    let holders: Vec<String> = st
        .holdings
        .values()
        .map(|h| h.player_id.clone())
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect();
    for player_id in holders {
        force_release_player(st, &player_id, "fix-edge");
    }
    let from = super::untangle_anim::snapshot_poses(st);
    seat_assembled_edge(
        &mut st.board,
        &st.setup,
        st.cols,
        st.rows,
        st.cell_w,
        st.cell_h,
    );
    let to = super::untangle_anim::snapshot_poses(st);
    st.bump_board_rev();
    for player in st.players.values_mut() {
        player.wants_resync = true;
    }
    if super::untangle_anim::poses_differ(&from, &to) {
        super::untangle_anim::start(st, from, to);
    }
    let event = st.server_envelope(server_envelope::Body::GameEvent(GameEvent {
        kind: game_event::Kind::FixEdge as i32,
        message: "fix-edge".into(),
        released_piece_indices: Vec::new(),
        board: Some(st.board.clone()),
    }));
    super::fanout::broadcast_input(st, event);
}

pub fn after_board_change(st: &mut RoomState) {
    if st.board.edge_fixed {
        refresh_fixed_group(&mut st.board, st.cols, st.rows);
        let group_id = st.board.edge_group_id;
        let held: std::collections::HashSet<u32> = st.holdings.keys().copied().collect();
        separate_from_fixed_except(&mut st.board, group_id, st.cell_w, st.cell_h, &held);
        return;
    }
    if assembled_edge_group(&st.board, st.cols, st.rows).is_none() {
        st.pending_fix_edge_initiator.clear();
    }
}

pub fn cancel_timeout(st: &mut RoomState) {
    st.fix_edge_vote.phase = UntangleVotePhase::Idle;
    st.fix_edge_vote.request_id.clear();
    st.fix_edge_vote.initiator_player_id.clear();
    st.fix_edge_vote.ballots.clear();
    st.fix_edge_vote.deadline_ms = 0;
    st.fix_edge_vote.resolution = UntangleVoteResolution::Timeout;
    broadcast_vote(st);
}

pub fn resolve(st: &mut RoomState, passed: bool, resolution: UntangleVoteResolution) {
    st.fix_edge_vote.phase = if passed {
        UntangleVotePhase::Passed
    } else {
        UntangleVotePhase::Failed
    };
    st.fix_edge_vote.resolution = resolution;
    st.fix_edge_vote.deadline_ms = 0;
    if passed {
        apply_fix_edge(st);
    }
    broadcast_vote(st);
}

pub fn maybe_resolve_tally(st: &mut RoomState) {
    if st.fix_edge_vote.phase != UntangleVotePhase::Open {
        return;
    }
    let eligible = eligible_ids(st);
    let needed = yes_needed(eligible.len() as u32, st.untangle_config.approval_percent);
    let yes = yes_count(st, &eligible);
    let no = no_count(st, &eligible);
    let remaining = (eligible.len() as u32).saturating_sub(yes + no);
    if yes >= needed {
        resolve(st, true, UntangleVoteResolution::Tally);
        return;
    }
    if yes + remaining < needed {
        resolve(st, false, UntangleVoteResolution::Tally);
    }
}
