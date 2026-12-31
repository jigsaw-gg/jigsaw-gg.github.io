use std::collections::HashMap;

use super::fix_edge_tally::{broadcast_vote, eligible_ids, maybe_resolve_tally, vote_update};
use super::{RoomState, now_ms};
use crate::game::fix_edge::assembled_edge_group;
use crate::proto::game::v1::{
    CastFixEdgeVote, UntangleVotePhase, UntangleVoteResolution, VetoFixEdge,
};

#[derive(Clone)]
pub struct FixEdgeVoteState {
    pub phase: UntangleVotePhase,
    pub request_id: String,
    pub initiator_player_id: String,
    pub ballots: HashMap<String, bool>,
    pub deadline_ms: i64,
    pub resolution: UntangleVoteResolution,
    pub autostarted: bool,
}

impl Default for FixEdgeVoteState {
    fn default() -> Self {
        Self {
            phase: UntangleVotePhase::Idle,
            request_id: String::new(),
            initiator_player_id: String::new(),
            ballots: HashMap::new(),
            deadline_ms: 0,
            resolution: UntangleVoteResolution::Unspecified,
            autostarted: false,
        }
    }
}

fn vote_busy(st: &RoomState) -> bool {
    super::untangle_anim::animating(st)
        || st.untangle_vote.phase == UntangleVotePhase::Open
        || st.fix_edge_vote.phase == UntangleVotePhase::Open
}

pub fn edge_ready(st: &RoomState) -> bool {
    !st.board.edge_fixed && assembled_edge_group(&st.board, st.cols, st.rows).is_some()
}

pub fn handle_request(st: &mut RoomState, player_id: &str) {
    if st.won || super::untangle_anim::animating(st) {
        return;
    }
    if st.fix_edge_vote.phase == UntangleVotePhase::Open {
        if eligible_ids(st).iter().any(|id| id == player_id) {
            broadcast_vote(st);
        }
        return;
    }
    if st.untangle_vote.phase == UntangleVotePhase::Open {
        return;
    }
    if !edge_ready(st) {
        return;
    }
    start_vote(st, player_id, false);
}

pub fn maybe_autostart(st: &mut RoomState, player_id: &str) {
    if st.won || st.fix_edge_autostart_used {
        st.pending_fix_edge_initiator.clear();
        return;
    }
    if !edge_ready(st) {
        st.pending_fix_edge_initiator.clear();
        return;
    }
    if vote_busy(st) {
        if st.pending_fix_edge_initiator.is_empty() {
            st.pending_fix_edge_initiator = player_id.to_string();
        }
        return;
    }
    start_vote(st, player_id, true);
}

pub fn start_pending_if_ready(st: &mut RoomState) {
    if st.fix_edge_autostart_used {
        st.pending_fix_edge_initiator.clear();
        return;
    }
    if st.pending_fix_edge_initiator.is_empty() {
        return;
    }
    if vote_busy(st) || !edge_ready(st) {
        if !edge_ready(st) {
            st.pending_fix_edge_initiator.clear();
        }
        return;
    }
    let initiator = st.pending_fix_edge_initiator.clone();
    st.pending_fix_edge_initiator.clear();
    start_vote(st, &initiator, true);
}

fn start_vote(st: &mut RoomState, player_id: &str, autostarted: bool) {
    let eligible = eligible_ids(st);
    let initiator = if eligible.iter().any(|id| id == player_id) {
        player_id.to_string()
    } else if let Some(first) = eligible.first() {
        first.clone()
    } else {
        return;
    };
    st.fix_edge_autostart_used = true;
    st.pending_fix_edge_initiator.clear();
    st.fix_edge_seq = st.fix_edge_seq.wrapping_add(1);
    st.fix_edge_vote = FixEdgeVoteState {
        phase: UntangleVotePhase::Open,
        request_id: format!("{}-edge-{}", st.game_id, st.fix_edge_seq),
        initiator_player_id: initiator.clone(),
        ballots: if autostarted {
            HashMap::new()
        } else {
            HashMap::from([(initiator, true)])
        },
        deadline_ms: now_ms() + i64::from(st.untangle_config.timeout_ms),
        resolution: UntangleVoteResolution::Unspecified,
        autostarted,
    };
    maybe_resolve_tally(st);
    if st.fix_edge_vote.phase == UntangleVotePhase::Open {
        broadcast_vote(st);
    }
}

pub fn handle_cast(st: &mut RoomState, player_id: &str, vote: CastFixEdgeVote) {
    if st.fix_edge_vote.phase != UntangleVotePhase::Open {
        return;
    }
    let eligible = eligible_ids(st);
    if !eligible.iter().any(|id| id == player_id) {
        return;
    }
    st.fix_edge_vote
        .ballots
        .insert(player_id.to_string(), vote.approve);
    maybe_resolve_tally(st);
    if st.fix_edge_vote.phase == UntangleVotePhase::Open {
        broadcast_vote(st);
    }
}

pub fn handle_veto(st: &mut RoomState, player_id: &str, veto: VetoFixEdge) {
    if player_id != st.creator_player_id {
        return;
    }
    if st.fix_edge_vote.phase != UntangleVotePhase::Open {
        return;
    }
    super::fix_edge_tally::resolve(st, veto.approve, UntangleVoteResolution::Veto);
}

pub fn tick_vote(st: &mut RoomState) {
    start_pending_if_ready(st);
    if st.fix_edge_vote.phase != UntangleVotePhase::Open {
        return;
    }
    maybe_resolve_tally(st);
    if st.fix_edge_vote.phase != UntangleVotePhase::Open {
        return;
    }
    if now_ms() >= st.fix_edge_vote.deadline_ms {
        super::fix_edge_tally::cancel_timeout(st);
    }
}

pub fn current_update(st: &RoomState) -> crate::proto::game::v1::FixEdgeVoteUpdate {
    vote_update(st)
}

pub fn cancel_idle(st: &mut RoomState) {
    if st.fix_edge_vote.phase != UntangleVotePhase::Open {
        return;
    }
    st.fix_edge_vote.phase = UntangleVotePhase::Idle;
    st.fix_edge_vote.request_id.clear();
    st.fix_edge_vote.initiator_player_id.clear();
    st.fix_edge_vote.ballots.clear();
    st.fix_edge_vote.deadline_ms = 0;
    st.fix_edge_vote.resolution = UntangleVoteResolution::Unspecified;
    st.fix_edge_vote.autostarted = false;
    st.pending_fix_edge_initiator.clear();
    broadcast_vote(st);
}
