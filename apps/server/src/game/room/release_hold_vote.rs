use std::collections::HashMap;

use super::release_hold_tally::{broadcast_vote, cancel_timeout, maybe_resolve_tally, resolve};
use super::{RoomState, now_ms};
use crate::proto::game::v1::{
    CastReleaseHoldVote, RequestReleaseHold, UntangleVotePhase, UntangleVoteResolution,
    VetoReleaseHold,
};

pub const HOLD_DEADLINE_MS: i64 = 30_000;

#[derive(Clone)]
pub struct ReleaseHoldVoteState {
    pub phase: UntangleVotePhase,
    pub request_id: String,
    pub initiator_player_id: String,
    pub ballots: HashMap<String, bool>,
    pub deadline_ms: i64,
    pub resolution: UntangleVoteResolution,
    pub group_id: u32,
    pub anchor_piece_index: u32,
    pub holder_player_id: String,
}

impl Default for ReleaseHoldVoteState {
    fn default() -> Self {
        Self {
            phase: UntangleVotePhase::Idle,
            request_id: String::new(),
            initiator_player_id: String::new(),
            ballots: HashMap::new(),
            deadline_ms: 0,
            resolution: UntangleVoteResolution::Unspecified,
            group_id: 0,
            anchor_piece_index: 0,
            holder_player_id: String::new(),
        }
    }
}

pub fn handle_request(st: &mut RoomState, player_id: &str, req: RequestReleaseHold) {
    if st.won || super::untangle_anim::animating(st) {
        return;
    }
    if st.release_hold_vote.phase == UntangleVotePhase::Open {
        if eligible_ids(st).iter().any(|id| id == player_id) {
            broadcast_vote(st);
        }
        return;
    }
    let Some(hold) = hold_for_request(st, &req) else {
        return;
    };
    let group_id = hold.group_id;
    let anchor_piece_index = hold.anchor_piece_index;
    let holder_player_id = hold.player_id.clone();
    let held_since_ms = hold.held_since_ms;
    if now_ms().saturating_sub(held_since_ms) < HOLD_DEADLINE_MS {
        return;
    }
    let eligible = eligible_ids_for_holder(st, &holder_player_id);
    if !eligible.iter().any(|id| id == player_id) {
        return;
    }
    st.release_hold_seq = st.release_hold_seq.wrapping_add(1);
    st.release_hold_vote = ReleaseHoldVoteState {
        phase: UntangleVotePhase::Open,
        request_id: format!("{}-rh-{}", st.game_id, st.release_hold_seq),
        initiator_player_id: player_id.to_string(),
        ballots: HashMap::from([(player_id.to_string(), true)]),
        deadline_ms: now_ms() + i64::from(st.untangle_config.timeout_ms),
        resolution: UntangleVoteResolution::Unspecified,
        group_id,
        anchor_piece_index,
        holder_player_id,
    };
    maybe_resolve_tally(st);
    if st.release_hold_vote.phase == UntangleVotePhase::Open {
        broadcast_vote(st);
    }
}

pub fn handle_cast(st: &mut RoomState, player_id: &str, vote: CastReleaseHoldVote) {
    if st.release_hold_vote.phase != UntangleVotePhase::Open {
        return;
    }
    if player_id == st.release_hold_vote.holder_player_id {
        return;
    }
    let eligible = eligible_ids(st);
    if !eligible.iter().any(|id| id == player_id) {
        return;
    }
    st.release_hold_vote
        .ballots
        .insert(player_id.to_string(), vote.approve);
    maybe_resolve_tally(st);
    if st.release_hold_vote.phase == UntangleVotePhase::Open {
        broadcast_vote(st);
    }
}

pub fn handle_veto(st: &mut RoomState, player_id: &str, veto: VetoReleaseHold) {
    if player_id != st.creator_player_id {
        return;
    }
    if st.release_hold_vote.phase != UntangleVotePhase::Open {
        return;
    }
    resolve(st, veto.approve, UntangleVoteResolution::Veto);
}

pub fn tick_vote(st: &mut RoomState) {
    if st.release_hold_vote.phase != UntangleVotePhase::Open {
        return;
    }
    if !hold_still_overdue(st) {
        cancel_idle(st);
        return;
    }
    maybe_resolve_tally(st);
    if st.release_hold_vote.phase != UntangleVotePhase::Open {
        return;
    }
    if now_ms() >= st.release_hold_vote.deadline_ms {
        cancel_timeout(st);
    }
}

pub fn cancel_idle(st: &mut RoomState) {
    if st.release_hold_vote.phase != UntangleVotePhase::Open {
        return;
    }
    st.release_hold_vote.phase = UntangleVotePhase::Idle;
    st.release_hold_vote.request_id.clear();
    st.release_hold_vote.initiator_player_id.clear();
    st.release_hold_vote.ballots.clear();
    st.release_hold_vote.deadline_ms = 0;
    st.release_hold_vote.resolution = UntangleVoteResolution::Unspecified;
    st.release_hold_vote.holder_player_id.clear();
    broadcast_vote(st);
}

fn hold_for_request<'a>(st: &'a RoomState, req: &RequestReleaseHold) -> Option<&'a super::Hold> {
    if let Some(hold) = st.holdings.get(&req.group_id) {
        return Some(hold);
    }
    st.piece(req.anchor_piece_index)
        .and_then(|piece| st.holdings.get(&piece.group_id))
}

fn hold_still_overdue(st: &RoomState) -> bool {
    let Some(hold) = st.holdings.get(&st.release_hold_vote.group_id) else {
        return false;
    };
    hold.player_id == st.release_hold_vote.holder_player_id
        && now_ms().saturating_sub(hold.held_since_ms) >= HOLD_DEADLINE_MS
}

fn eligible_ids_for_holder(st: &RoomState, holder_player_id: &str) -> Vec<String> {
    super::untangle_tally::eligible_ids(st)
        .into_iter()
        .filter(|id| id != holder_player_id)
        .collect()
}

pub fn eligible_ids(st: &RoomState) -> Vec<String> {
    eligible_ids_for_holder(st, &st.release_hold_vote.holder_player_id)
}
