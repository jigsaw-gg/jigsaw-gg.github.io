use std::collections::HashSet;

use super::fanout::send_input_to;
use super::{Hold, RoomState, now_ms};
use crate::otel;
use crate::proto::game::v1::{ClaimResult, server_envelope};

pub(super) fn handle_claim(
    st: &mut RoomState,
    player_id: &str,
    claim: crate::proto::game::v1::ClaimControl,
) {
    let _guard = otel::piece_logic_span("claim").entered();
    otel::record_room_actor(&st.game_id, player_id);
    if st.won || super::untangle_anim::animating(st) {
        let result = st.server_envelope(server_envelope::Body::ClaimResult(ClaimResult {
            client_claim_id: claim.client_claim_id,
            accepted: false,
            granted_piece_indices: Vec::new(),
            denied_piece_indices: claim.piece_indices.clone(),
            holder_player_id: String::new(),
        }));
        send_input_to(st, player_id, result);
        return;
    }
    let mut granted = Vec::new();
    let mut denied = Vec::new();
    let mut holder = String::new();

    // Expand to unique group memberships for requested pieces.
    let mut groups: HashSet<u32> = HashSet::new();
    for idx in &claim.piece_indices {
        if let Some(p) = st.piece(*idx) {
            groups.insert(p.group_id);
        } else {
            denied.push(*idx);
        }
    }

    for group_id in groups {
        let members = st.group_members(group_id);
        let contested = members.iter().find_map(|m| {
            let h = st.holder_of_piece(*m)?;
            if h != player_id {
                Some(h.to_string())
            } else {
                None
            }
        });
        if crate::game::fix_edge::group_is_fixed(&st.board, group_id) {
            denied.extend(members);
        } else if let Some(other) = contested {
            denied.extend(members);
            if holder.is_empty() {
                holder = other;
            }
        } else {
            granted.extend(members.iter().copied());
            let anchor = if members.contains(&claim.anchor_piece_index) {
                claim.anchor_piece_index
            } else {
                *members.first().unwrap_or(&group_id)
            };
            let held_since_ms = st
                .holdings
                .get(&group_id)
                .filter(|hold| hold.player_id == player_id)
                .map(|hold| hold.held_since_ms)
                .unwrap_or_else(now_ms);
            st.holdings.insert(
                group_id,
                Hold {
                    player_id: player_id.to_string(),
                    anchor_piece_index: anchor,
                    group_id,
                    members: members.clone(),
                    held_since_ms,
                },
            );
        }
    }

    let accepted = !granted.is_empty();
    if accepted {
        st.note_human_piece_move(player_id);
    }
    let result = st.server_envelope(server_envelope::Body::ClaimResult(ClaimResult {
        client_claim_id: claim.client_claim_id,
        accepted,
        granted_piece_indices: granted,
        denied_piece_indices: denied,
        holder_player_id: holder,
    }));
    send_input_to(st, player_id, result);
}
