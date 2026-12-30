use super::RoomState;
use crate::game::constants::{HEARTBEAT_TIMEOUT_MS, RELAY_TICK_HZ, TICK_HZ};
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{StreamFrame, StreamKind, Welcome, server_envelope};

pub(super) fn welcome_frame(
    st: &mut RoomState,
    player_id: &str,
    dual: bool,
    transport: crate::proto::game::v1::TransportKind,
) -> StreamFrame {
    let welcome_body = st.server_envelope(server_envelope::Body::Welcome(Welcome {
        player_id: player_id.to_string(),
        board: Some(st.welcome_board()),
        players: st.snapshot_players(),
        holdings: st.holdings_proto(),
        tick_hz: if st.sync_profile == SyncProfile::Relay {
            RELAY_TICK_HZ
        } else {
            TICK_HZ
        },
        heartbeat_timeout_ms: HEARTBEAT_TIMEOUT_MS,
        dual_bidi_streams: dual,
        transport: transport as i32,
        presentation_delay_ms: if st.sync_profile == SyncProfile::Relay {
            0
        } else {
            st.presentation_delay_ms
        },
        sync_profile: st.sync_profile.to_proto() as i32,
        creator_player_id: st.creator_player_id.clone(),
        untangle_vote_config: Some(st.untangle_config),
        untangle_vote: Some(super::untangle_vote::vote_update(st)),
        won: st.won,
        release_hold_vote: Some(super::release_hold_tally::vote_update(st)),
        fix_edge_vote: Some(super::fix_edge_vote::current_update(st)),
    }));
    StreamFrame {
        stream: StreamKind::World as i32,
        seq: welcome_body.seq,
        time_ms: welcome_body.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(
            welcome_body,
        )),
    }
}
