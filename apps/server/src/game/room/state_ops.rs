use super::state::{PlayerOut, RoomState, now_ms};
use crate::game::pose_delta::RecipientSync;
use crate::otel;
use crate::proto::game::v1::{HeldGroup, PieceState, PlayerInfo, ServerEnvelope, server_envelope};

impl RoomState {
    pub(in crate::game::room) fn session_elapsed_ms(&self) -> i64 {
        self.session_started_at.elapsed().as_millis() as i64
    }

    pub fn snapshot_players(&self) -> Vec<PlayerInfo> {
        let mut list: Vec<_> = self
            .players
            .iter()
            .map(|(id, p)| PlayerInfo {
                player_id: id.clone(),
                display_name: p.display_name.clone(),
                online: super::scenario::player_visible(p),
                connections: p.connections,
            })
            .collect();
        list.sort_by(|a, b| a.player_id.cmp(&b.player_id));
        list
    }

    pub fn holdings_proto(&self) -> Vec<HeldGroup> {
        self.holdings
            .values()
            .map(|h| HeldGroup {
                player_id: h.player_id.clone(),
                anchor_piece_index: h.anchor_piece_index,
                group_id: h.group_id,
                member_piece_indices: h.members.clone(),
                rotation: self
                    .board
                    .pieces
                    .iter()
                    .find(|p| p.group_id == h.group_id)
                    .map_or(0, |p| p.rotation),
                held_since_server_ms: h.held_since_ms,
            })
            .collect()
    }

    pub(in crate::game::room) fn next_seq(&mut self) -> u64 {
        self.server_seq = self.server_seq.wrapping_add(1);
        self.server_seq
    }

    pub(in crate::game::room) fn server_envelope(
        &mut self,
        body: server_envelope::Body,
    ) -> ServerEnvelope {
        let session_elapsed_ms = self.session_elapsed_ms();
        otel::touch_game_session_clock(&self.game_id, session_elapsed_ms);
        ServerEnvelope {
            game_id: self.game_id.clone(),
            seq: self.next_seq(),
            server_time_ms: now_ms(),
            session_elapsed_ms,
            body: Some(body),
        }
    }

    pub(in crate::game::room) fn piece_mut(&mut self, index: u32) -> Option<&mut PieceState> {
        self.board
            .pieces
            .iter_mut()
            .find(|p| p.piece_index == index)
    }

    pub(in crate::game::room) fn piece(&self, index: u32) -> Option<&PieceState> {
        self.board.pieces.iter().find(|p| p.piece_index == index)
    }

    pub(in crate::game::room) fn group_members(&self, group_id: u32) -> Vec<u32> {
        self.board
            .pieces
            .iter()
            .filter(|p| p.group_id == group_id)
            .map(|p| p.piece_index)
            .collect()
    }

    pub(in crate::game::room) fn holder_of_piece(&self, piece_index: u32) -> Option<&str> {
        let group = self.piece(piece_index)?.group_id;
        self.holdings.get(&group).map(|h| h.player_id.as_str())
    }

    pub(in crate::game::room) fn bump_board_rev(&mut self) {
        self.board.board_rev = self.board.board_rev.wrapping_add(1);
    }

    pub fn has_player(&self, player_id: &str) -> bool {
        self.players.contains_key(player_id)
    }

    pub(in crate::game::room) fn recipient_out(&self, id: &str) -> Option<&PlayerOut> {
        self.players
            .get(id)
            .and_then(|p| p.out.as_ref())
            .or_else(|| self.observers.get(id).and_then(|o| o.out.as_ref()))
    }

    pub(in crate::game::room) fn recipient_sync_mut(
        &mut self,
        id: &str,
    ) -> Option<&mut RecipientSync> {
        if self.players.contains_key(id) {
            return self.players.get_mut(id).map(|p| &mut p.sync);
        }
        self.observers.get_mut(id).map(|o| &mut o.sync)
    }

    pub(in crate::game::room) fn recipient_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.players.keys().cloned().collect();
        ids.extend(self.observers.keys().cloned());
        ids
    }

    pub(in crate::game::room) fn any_socket_open(&self) -> bool {
        self.players.values().any(|p| p.out.is_some())
            || self.observers.values().any(|o| o.out.is_some())
    }

    /// Resting board only. In-progress grabs stay on the hold trajectory and
    /// are not part of the document.
    pub fn save_document(&self) -> Result<String, String> {
        crate::game::save::document_from_board(&self.setup, self.cols, self.rows, &self.board)
    }
}
