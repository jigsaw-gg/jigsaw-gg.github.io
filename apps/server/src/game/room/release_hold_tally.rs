use super::RoomState;
use super::fanout::broadcast_world;
use super::release_hold_vote::eligible_ids;
use super::tick::force_release_player;
use crate::proto::game::v1::{
    ReleaseHoldVoteUpdate, UntangleVoteBallot, UntangleVoteChoice, UntangleVotePhase,
    UntangleVoteResolution, UntangleVoter, server_envelope,
};

pub fn vote_update(st: &RoomState) -> ReleaseHoldVoteUpdate {
    let eligible = eligible_ids(st);
    let mut ballots: Vec<UntangleVoteBallot> = st
        .release_hold_vote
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
            let choice = match st.release_hold_vote.ballots.get(player_id) {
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
    ReleaseHoldVoteUpdate {
        phase: st.release_hold_vote.phase as i32,
        request_id: st.release_hold_vote.request_id.clone(),
        initiator_player_id: st.release_hold_vote.initiator_player_id.clone(),
        ballots,
        voters,
        eligible_count: eligible.len() as u32,
        yes_needed: super::untangle_tally::yes_needed(
            eligible.len() as u32,
            st.untangle_config.approval_percent,
        ),
        config: Some(st.untangle_config),
        creator_player_id: st.creator_player_id.clone(),
        deadline_ms: st.release_hold_vote.deadline_ms,
        resolution: st.release_hold_vote.resolution as i32,
        group_id: st.release_hold_vote.group_id,
        anchor_piece_index: st.release_hold_vote.anchor_piece_index,
        holder_player_id: st.release_hold_vote.holder_player_id.clone(),
    }
}

pub fn broadcast_vote(st: &mut RoomState) {
    let env = st.server_envelope(server_envelope::Body::ReleaseHoldVote(vote_update(st)));
    let frame = crate::proto::game::v1::StreamFrame {
        stream: crate::proto::game::v1::StreamKind::World as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    };
    broadcast_world(st, frame);
}

pub fn cancel_timeout(st: &mut RoomState) {
    st.release_hold_vote.phase = UntangleVotePhase::Idle;
    st.release_hold_vote.request_id.clear();
    st.release_hold_vote.initiator_player_id.clear();
    st.release_hold_vote.ballots.clear();
    st.release_hold_vote.deadline_ms = 0;
    st.release_hold_vote.resolution = UntangleVoteResolution::Timeout;
    broadcast_vote(st);
}

pub fn resolve(st: &mut RoomState, passed: bool, resolution: UntangleVoteResolution) {
    st.release_hold_vote.phase = if passed {
        UntangleVotePhase::Passed
    } else {
        UntangleVotePhase::Failed
    };
    st.release_hold_vote.resolution = resolution;
    st.release_hold_vote.deadline_ms = 0;
    if passed {
        let holder = st.release_hold_vote.holder_player_id.clone();
        if !holder.is_empty() {
            force_release_player(st, &holder, "release vote");
        }
    }
    broadcast_vote(st);
}

pub fn maybe_resolve_tally(st: &mut RoomState) {
    if st.release_hold_vote.phase != UntangleVotePhase::Open {
        return;
    }
    let eligible = eligible_ids(st);
    let needed = super::untangle_tally::yes_needed(
        eligible.len() as u32,
        st.untangle_config.approval_percent,
    );
    let yes = eligible
        .iter()
        .filter(|id| st.release_hold_vote.ballots.get(*id) == Some(&true))
        .count() as u32;
    let no = eligible
        .iter()
        .filter(|id| st.release_hold_vote.ballots.get(*id) == Some(&false))
        .count() as u32;
    let remaining = (eligible.len() as u32).saturating_sub(yes + no);
    if yes >= needed {
        resolve(st, true, UntangleVoteResolution::Tally);
        return;
    }
    if yes + remaining < needed {
        resolve(st, false, UntangleVoteResolution::Tally);
    }
}
