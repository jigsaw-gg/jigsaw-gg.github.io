use std::collections::HashMap;

use super::untangle_tally::{
    broadcast_vote, cancel_timeout, clamp_config, eligible_ids, maybe_resolve_tally, resolve,
};
use super::{RoomState, now_ms};
use crate::proto::game::v1::{
    CastUntangleVote, SetUntangleVoteConfig, UntangleVotePhase, UntangleVoteResolution,
    VetoUntangle,
};

pub use super::untangle_tally::{default_config, vote_update};

#[derive(Clone)]
pub struct UntangleVoteState {
    pub phase: UntangleVotePhase,
    pub request_id: String,
    pub initiator_player_id: String,
    pub ballots: HashMap<String, bool>,
    pub deadline_ms: i64,
    pub resolution: UntangleVoteResolution,
}

impl Default for UntangleVoteState {
    fn default() -> Self {
        Self {
            phase: UntangleVotePhase::Idle,
            request_id: String::new(),
            initiator_player_id: String::new(),
            ballots: HashMap::new(),
            deadline_ms: 0,
            resolution: UntangleVoteResolution::Unspecified,
        }
    }
}

pub fn handle_request(st: &mut RoomState, player_id: &str) {
    if st.won || super::untangle_anim::animating(st) {
        return;
    }
    if st.untangle_vote.phase == UntangleVotePhase::Open {
        // The caller may have missed the world-stream snapshot (stalled
        // socket, or a Welcome applied after the first broadcast).
        if eligible_ids(st).iter().any(|id| id == player_id) {
            broadcast_vote(st);
        }
        return;
    }
    if st.fix_edge_vote.phase == UntangleVotePhase::Open {
        return;
    }
    let eligible = eligible_ids(st);
    if !eligible.iter().any(|id| id == player_id) {
        return;
    }
    st.untangle_seq = st.untangle_seq.wrapping_add(1);
    st.untangle_vote = UntangleVoteState {
        phase: UntangleVotePhase::Open,
        request_id: format!("{}-{}", st.game_id, st.untangle_seq),
        initiator_player_id: player_id.to_string(),
        ballots: HashMap::from([(player_id.to_string(), true)]),
        deadline_ms: now_ms() + i64::from(st.untangle_config.timeout_ms),
        resolution: UntangleVoteResolution::Unspecified,
    };
    maybe_resolve_tally(st);
    if st.untangle_vote.phase == UntangleVotePhase::Open {
        broadcast_vote(st);
    }
}

pub fn handle_cast(st: &mut RoomState, player_id: &str, vote: CastUntangleVote) {
    if st.untangle_vote.phase != UntangleVotePhase::Open {
        return;
    }
    let eligible = eligible_ids(st);
    if !eligible.iter().any(|id| id == player_id) {
        return;
    }
    st.untangle_vote
        .ballots
        .insert(player_id.to_string(), vote.approve);
    maybe_resolve_tally(st);
    if st.untangle_vote.phase == UntangleVotePhase::Open {
        broadcast_vote(st);
    }
}

pub fn handle_veto(st: &mut RoomState, player_id: &str, veto: VetoUntangle) {
    if player_id != st.creator_player_id {
        return;
    }
    if st.untangle_vote.phase != UntangleVotePhase::Open {
        return;
    }
    resolve(st, veto.approve, UntangleVoteResolution::Veto);
}

pub fn handle_set_config(st: &mut RoomState, player_id: &str, req: SetUntangleVoteConfig) {
    if player_id != st.creator_player_id {
        return;
    }
    let Some(config) = req.config else {
        return;
    };
    st.untangle_config = clamp_config(config);
    maybe_resolve_tally(st);
    super::fix_edge_tally::maybe_resolve_tally(st);
    broadcast_vote(st);
    super::fix_edge_tally::broadcast_vote(st);
}

pub fn tick_vote(st: &mut RoomState) {
    if st.untangle_vote.phase != UntangleVotePhase::Open {
        return;
    }
    maybe_resolve_tally(st);
    if st.untangle_vote.phase != UntangleVotePhase::Open {
        return;
    }
    if now_ms() >= st.untangle_vote.deadline_ms {
        cancel_timeout(st);
    }
}
