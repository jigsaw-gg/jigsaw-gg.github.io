use super::RoomState;
use super::fanout::send_input_to;
use crate::proto::game::v1::{MergeGroups, MergeResult, server_envelope};

const COMMITTED_MERGE_LIMIT: usize = 32;

/// One accepted join. Later requests that still name a group this commit
/// removed, or a piece that no longer sits in either requested group, lose.
#[derive(Clone)]
pub(super) struct CommittedMerge {
    pub(super) player_id: String,
    pub(super) client_merge_id: u64,
    pub(super) moving_group_id: u32,
    pub(super) target_group_id: u32,
    pub(super) resulting_group_id: u32,
    pub(super) members: Vec<u32>,
}

pub(super) fn remember_commit(st: &mut RoomState, commit: CommittedMerge) {
    st.committed_merges.push_back(commit);
    while st.committed_merges.len() > COMMITTED_MERGE_LIMIT {
        st.committed_merges.pop_front();
    }
}

/// Same player, same id, same two groups: the join already committed.
pub(super) fn replay_of(
    st: &RoomState,
    player_id: &str,
    merge: &MergeGroups,
) -> Option<CommittedMerge> {
    st.committed_merges
        .iter()
        .rev()
        .find(|prior| {
            prior.player_id == player_id
                && prior.client_merge_id == merge.client_merge_id
                && prior.moving_group_id == merge.moving_group_id
                && prior.target_group_id == merge.target_group_id
        })
        .cloned()
}

pub(super) fn reply_committed(
    st: &mut RoomState,
    player_id: &str,
    merge: &MergeGroups,
    prior: &CommittedMerge,
) {
    let resulting = current_resulting_group(st, prior);
    let members = st.group_members(resulting);
    let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
        client_merge_id: merge.client_merge_id,
        accepted: true,
        resulting_group_id: resulting,
        member_piece_indices: members,
        board: Some(st.board.clone()),
        reject_reason: String::new(),
    }));
    send_input_to(st, player_id, result);
}

fn current_resulting_group(st: &RoomState, prior: &CommittedMerge) -> u32 {
    if !st.group_members(prior.resulting_group_id).is_empty() {
        return prior.resulting_group_id;
    }
    prior
        .members
        .iter()
        .find_map(|idx| st.piece(*idx).map(|piece| piece.group_id))
        .unwrap_or(prior.resulting_group_id)
}

/// True when an earlier commit already moved a group or piece this request names.
pub(super) fn conflicts_with_committed_merge(st: &RoomState, merge: &MergeGroups) -> bool {
    let pieces = requested_pieces(st, merge);
    st.committed_merges.iter().any(|prior| {
        let consumed = [merge.moving_group_id, merge.target_group_id]
            .into_iter()
            .any(|id| {
                (id == prior.moving_group_id || id == prior.target_group_id)
                    && id != prior.resulting_group_id
                    && st.group_members(id).is_empty()
            });
        if consumed {
            return true;
        }
        let overlaps = pieces.iter().any(|idx| prior.members.contains(idx));
        overlaps
            && pieces.iter().any(|idx| {
                st.piece(*idx).is_none_or(|piece| {
                    piece.group_id != merge.moving_group_id
                        && piece.group_id != merge.target_group_id
                })
            })
    })
}

fn requested_pieces(st: &RoomState, merge: &MergeGroups) -> Vec<u32> {
    let mut pieces = Vec::new();
    if merge.moving_member_indices.is_empty() {
        pieces.extend(st.group_members(merge.moving_group_id));
    } else {
        pieces.extend(merge.moving_member_indices.iter().copied());
    }
    if merge.target_member_indices.is_empty() {
        pieces.extend(st.group_members(merge.target_group_id));
    } else {
        pieces.extend(merge.target_member_indices.iter().copied());
    }
    pieces.sort_unstable();
    pieces.dedup();
    pieces
}
