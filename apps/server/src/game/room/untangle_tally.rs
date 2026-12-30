use super::RoomState;
use super::fanout::broadcast_world;
use super::tick::force_release_player;
use crate::game::untangle::untangle_board;
use crate::proto::game::v1::{
    GameEvent, UntangleVoteBallot, UntangleVoteChoice, UntangleVoteConfig, UntangleVotePhase,
    UntangleVoteResolution, UntangleVoteUpdate, UntangleVoter, game_event, server_envelope,
};

pub const DEFAULT_APPROVAL_PERCENT: u32 = 80;
pub const DEFAULT_TIMEOUT_MS: u32 = 60_000;
const MIN_TIMEOUT_MS: u32 = 5_000;
const MAX_TIMEOUT_MS: u32 = 180_000;

pub fn default_config() -> UntangleVoteConfig {
    UntangleVoteConfig {
        approval_percent: DEFAULT_APPROVAL_PERCENT,
        timeout_ms: DEFAULT_TIMEOUT_MS,
    }
}

pub fn clamp_config(config: UntangleVoteConfig) -> UntangleVoteConfig {
    UntangleVoteConfig {
        approval_percent: config.approval_percent.clamp(1, 100),
        timeout_ms: if config.timeout_ms == 0 {
            DEFAULT_TIMEOUT_MS
        } else {
            config.timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
        },
    }
}

pub fn eligible_ids(st: &RoomState) -> Vec<String> {
    let mut ids: Vec<String> = st
        .players
        .iter()
        .filter(|(_, p)| p.online && !p.bot && p.out.is_some())
        .map(|(id, _)| id.clone())
        .collect();
    ids.sort();
    ids
}

pub fn yes_needed(eligible: u32, approval_percent: u32) -> u32 {
    if eligible == 0 {
        return 0;
    }
    let numer = eligible.saturating_mul(approval_percent.max(1));
    numer.div_ceil(100).max(1)
}

pub fn yes_count(st: &RoomState, eligible: &[String]) -> u32 {
    eligible
        .iter()
        .filter(|id| st.untangle_vote.ballots.get(*id) == Some(&true))
        .count() as u32
}

pub fn no_count(st: &RoomState, eligible: &[String]) -> u32 {
    eligible
        .iter()
        .filter(|id| st.untangle_vote.ballots.get(*id) == Some(&false))
        .count() as u32
}

pub fn vote_update(st: &RoomState) -> UntangleVoteUpdate {
    let eligible = eligible_ids(st);
    let mut ballots: Vec<UntangleVoteBallot> = st
        .untangle_vote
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
            let choice = match st.untangle_vote.ballots.get(player_id) {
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
    UntangleVoteUpdate {
        phase: st.untangle_vote.phase as i32,
        request_id: st.untangle_vote.request_id.clone(),
        initiator_player_id: st.untangle_vote.initiator_player_id.clone(),
        ballots,
        voters,
        eligible_count: eligible.len() as u32,
        yes_needed: yes_needed(eligible.len() as u32, st.untangle_config.approval_percent),
        config: Some(st.untangle_config),
        creator_player_id: st.creator_player_id.clone(),
        deadline_ms: st.untangle_vote.deadline_ms,
        resolution: st.untangle_vote.resolution as i32,
    }
}

pub fn broadcast_vote(st: &mut RoomState) {
    let env = st.server_envelope(server_envelope::Body::UntangleVote(vote_update(st)));
    let frame = crate::proto::game::v1::StreamFrame {
        stream: crate::proto::game::v1::StreamKind::World as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    };
    broadcast_world(st, frame);
}

pub fn apply_untangle(st: &mut RoomState) {
    let holders: Vec<String> = st
        .holdings
        .values()
        .map(|h| h.player_id.clone())
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect();
    for player_id in holders {
        force_release_player(st, &player_id, "untangle");
    }
    let from = super::untangle_anim::snapshot_poses(st);
    let mut packed = st.board.clone();
    untangle_board(
        &mut packed,
        &st.setup,
        st.cols,
        st.rows,
        st.cell_w,
        st.cell_h,
    );
    if packed.edge_fixed {
        crate::game::fix_edge::seat_assembled_edge(
            &mut packed,
            &st.setup,
            st.cols,
            st.rows,
            st.cell_w,
            st.cell_h,
        );
    }
    let to: Vec<_> = packed
        .pieces
        .iter()
        .map(|piece| super::untangle_anim::PiecePose {
            piece_index: piece.piece_index,
            x_q: piece.x_q,
            y_q: piece.y_q,
        })
        .collect();
    st.bump_board_rev();
    for player in st.players.values_mut() {
        player.wants_resync = true;
    }
    if super::untangle_anim::poses_differ(&from, &to) {
        super::untangle_anim::start(st, from, to);
    } else {
        st.board = packed;
    }
    let event = st.server_envelope(server_envelope::Body::GameEvent(GameEvent {
        kind: game_event::Kind::Untangle as i32,
        message: "untangle".into(),
        released_piece_indices: Vec::new(),
        board: Some(st.board.clone()),
    }));
    super::fanout::broadcast_input(st, event);
}

pub fn cancel_timeout(st: &mut RoomState) {
    st.untangle_vote.phase = UntangleVotePhase::Idle;
    st.untangle_vote.request_id.clear();
    st.untangle_vote.initiator_player_id.clear();
    st.untangle_vote.ballots.clear();
    st.untangle_vote.deadline_ms = 0;
    st.untangle_vote.resolution = UntangleVoteResolution::Timeout;
    broadcast_vote(st);
    super::fix_edge_vote::start_pending_if_ready(st);
}

pub fn resolve(st: &mut RoomState, passed: bool, resolution: UntangleVoteResolution) {
    st.untangle_vote.phase = if passed {
        UntangleVotePhase::Passed
    } else {
        UntangleVotePhase::Failed
    };
    st.untangle_vote.resolution = resolution;
    st.untangle_vote.deadline_ms = 0;
    if passed {
        apply_untangle(st);
    }
    broadcast_vote(st);
    super::fix_edge_vote::start_pending_if_ready(st);
}

pub fn maybe_resolve_tally(st: &mut RoomState) {
    if st.untangle_vote.phase != UntangleVotePhase::Open {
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
