//! Live room: shared board + holdings + per-player streams + 10 Hz sim.

mod board_gap;
mod claim;
mod command;
mod fanout;
mod handle;
mod input;
mod merge;
mod merge_apply;
mod merge_commit;
mod merge_note;
mod pose;
mod release_hold_tally;
mod release_hold_vote;
mod scenario;
mod sim;
mod snap;
mod tick;
mod untangle_anim;
mod untangle_tally;
mod untangle_vote;
mod win;

#[cfg(test)]
mod tests;

pub use handle::{AttachResult, RoomCommand, RoomHandle};

use std::collections::{HashMap, VecDeque};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use self::merge_commit::CommittedMerge;
use bytes::Bytes;
use tokio::sync::mpsc;

use crate::game::grid::initial_board;
use crate::game::motion::Trajectory;
use crate::game::pose_delta::RecipientSync;
use crate::game::scenario::ScenarioDriver;
use crate::game::sync_profile::SyncProfile;
use crate::otel;
use crate::proto::game::v1::{
    BoardSnapshot, HeldGroup, MotionSample, PieceState, PlayerInfo, PuzzleSetup, ServerEnvelope,
    StreamFrame, TransportKind, UntangleVoteConfig, server_envelope,
};

#[derive(Debug, Clone)]
pub struct PlayerOut {
    /// Identifies this attach. A later detach from an older socket must not
    /// clear the replacement connection.
    pub conn_id: u64,
    pub input_tx: mpsc::UnboundedSender<StreamFrame>,
    pub world_tx: mpsc::UnboundedSender<StreamFrame>,
    /// WebTransport only. PoseFanout datagrams. Absent on WebSocket.
    pub motion_tx: Option<mpsc::UnboundedSender<Bytes>>,
    pub dual_bidi: bool,
    pub transport: TransportKind,
}

pub(super) struct Hold {
    player_id: String,
    anchor_piece_index: u32,
    group_id: u32,
    members: Vec<u32>,
    held_since_ms: i64,
}

struct PlayerRuntime {
    display_name: String,
    online: bool,
    /// Accepted merges by this player. Each join counts as one.
    connections: u32,
    /// Scripted remote pointer. No socket; ignored by heartbeat and empty-room.
    bot: bool,
    last_seen: Instant,
    last_seq: u64,
    /// CursorUpdate / MoveHeld only. Independent of `last_seq` so a datagram
    /// cannot retire a claim that is still in flight on the reliable stream.
    last_motion_seq: u64,
    cursor: Trajectory,
    held: Trajectory,
    /// Last cursor sample in relay profile (no server integration).
    relay_cursor: Option<MotionSample>,
    relay_held: Option<MotionSample>,
    out: Option<PlayerOut>,
    conn_id: u64,
    wants_resync: bool,
    /// Sparse PoseFanout packet ids and fingerprints for this recipient.
    sync: RecipientSync,
}

/// Passive watcher. Receives ticks and presence; not listed as a player.
struct ObserverRuntime {
    last_seen: Instant,
    last_seq: u64,
    out: Option<PlayerOut>,
    conn_id: u64,
    wants_resync: bool,
    sync: RecipientSync,
}

pub struct RoomState {
    pub game_id: String,
    setup: PuzzleSetup,
    cols: u32,
    rows: u32,
    cell_w: f32,
    cell_h: f32,
    pub board: BoardSnapshot,
    holdings: HashMap<u32, Hold>,
    players: HashMap<String, PlayerRuntime>,
    observers: HashMap<String, ObserverRuntime>,
    /// Last non-empty display name for each player id. Survives an explicit
    /// leave so a play attach that races the next JoinGame still has the name.
    known_display_names: HashMap<String, String>,
    tick_id: u64,
    server_seq: u64,
    empty_since: Option<Instant>,
    session_started_at: Instant,
    presentation_delay_ms: u32,
    sync_profile: SyncProfile,
    /// Rate-limit pose-only ticks between board ticks (both profiles).
    relay_last_pose_push: Option<Instant>,
    /// When false, rely on the room ticker only (keeps world rate sane under NETWORK_GLITCH).
    relay_extra_pose_ticks: bool,
    /// Scenario applies cursor and held, then pushes one pose for the pair.
    pose_push_deferred: bool,
    scenario: Option<ScenarioDriver>,
    /// While set, pose fanout is skipped. The reliable board tick still goes out.
    scenario_drop_until: Option<Instant>,
    /// Scenario 6: refuse new WebTransport play attaches.
    pub refuse_webtransport: bool,
    /// Scenarios 7 and 8: keep sockets, send no world ticks.
    scenario_silent: bool,
    /// Board frozen at silence start, used for Welcome during downtime.
    silence_board: Option<BoardSnapshot>,
    /// Accepted joins, oldest first. A later MergeGroups that still names a
    /// group these commits already changed is rejected and does not apply.
    committed_merges: VecDeque<CommittedMerge>,
    pub creator_player_id: String,
    /// Name from CreateGame. Used when the creator connects without one.
    pub creator_display_name: String,
    pub untangle_config: UntangleVoteConfig,
    pub untangle_vote: untangle_vote::UntangleVoteState,
    untangle_seq: u64,
    pub release_hold_vote: release_hold_vote::ReleaseHoldVoteState,
    release_hold_seq: u64,
    /// Set once the assembled board is upright. Piece mutations are ignored.
    pub won: bool,
    /// In-flight untangle motion. `None` when the board is idle.
    pub untangle_anim: Option<untangle_anim::UntangleAnim>,
    /// Dedup key for the last emitted `board_gap` span.
    last_board_gap_key: String,
}

impl RoomState {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        game_id: String,
        setup: PuzzleSetup,
        cols: u32,
        rows: u32,
        presentation_delay_ms: u32,
        sync_profile: SyncProfile,
        relay_extra_pose_ticks: bool,
        visual_scenario: i32,
        creator_player_id: String,
    ) -> Self {
        let cell_w = setup.image_width as f32 / cols.max(1) as f32;
        let cell_h = setup.image_height as f32 / rows.max(1) as f32;
        let board = initial_board(&setup, cols, rows);
        Self {
            game_id,
            setup,
            cols,
            rows,
            cell_w,
            cell_h,
            board,
            holdings: HashMap::new(),
            players: HashMap::new(),
            observers: HashMap::new(),
            known_display_names: HashMap::new(),
            tick_id: 0,
            server_seq: 0,
            empty_since: None,
            session_started_at: Instant::now(),
            presentation_delay_ms,
            sync_profile,
            relay_last_pose_push: None,
            relay_extra_pose_ticks,
            pose_push_deferred: false,
            scenario: ScenarioDriver::from_code(visual_scenario),
            scenario_drop_until: None,
            refuse_webtransport: false,
            scenario_silent: false,
            silence_board: None,
            committed_merges: VecDeque::new(),
            creator_player_id,
            creator_display_name: String::new(),
            untangle_config: untangle_vote::default_config(),
            untangle_vote: untangle_vote::UntangleVoteState::default(),
            untangle_seq: 0,
            release_hold_vote: release_hold_vote::ReleaseHoldVoteState::default(),
            release_hold_seq: 0,
            won: false,
            untangle_anim: None,
            last_board_gap_key: String::new(),
        }
    }

    fn session_elapsed_ms(&self) -> i64 {
        self.session_started_at.elapsed().as_millis() as i64
    }

    pub fn snapshot_players(&self) -> Vec<PlayerInfo> {
        let mut list: Vec<_> = self
            .players
            .iter()
            .map(|(id, p)| PlayerInfo {
                player_id: id.clone(),
                display_name: p.display_name.clone(),
                online: scenario::player_visible(p),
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

    fn next_seq(&mut self) -> u64 {
        self.server_seq = self.server_seq.wrapping_add(1);
        self.server_seq
    }

    fn server_envelope(&mut self, body: server_envelope::Body) -> ServerEnvelope {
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

    fn piece_mut(&mut self, index: u32) -> Option<&mut PieceState> {
        self.board
            .pieces
            .iter_mut()
            .find(|p| p.piece_index == index)
    }

    fn piece(&self, index: u32) -> Option<&PieceState> {
        self.board.pieces.iter().find(|p| p.piece_index == index)
    }

    fn group_members(&self, group_id: u32) -> Vec<u32> {
        self.board
            .pieces
            .iter()
            .filter(|p| p.group_id == group_id)
            .map(|p| p.piece_index)
            .collect()
    }

    fn holder_of_piece(&self, piece_index: u32) -> Option<&str> {
        let group = self.piece(piece_index)?.group_id;
        self.holdings.get(&group).map(|h| h.player_id.as_str())
    }

    fn bump_board_rev(&mut self) {
        self.board.board_rev = self.board.board_rev.wrapping_add(1);
    }

    pub fn has_player(&self, player_id: &str) -> bool {
        self.players.contains_key(player_id)
    }

    pub(super) fn recipient_out(&self, id: &str) -> Option<&PlayerOut> {
        self.players
            .get(id)
            .and_then(|p| p.out.as_ref())
            .or_else(|| self.observers.get(id).and_then(|o| o.out.as_ref()))
    }

    pub(super) fn recipient_sync_mut(&mut self, id: &str) -> Option<&mut RecipientSync> {
        if self.players.contains_key(id) {
            return self.players.get_mut(id).map(|p| &mut p.sync);
        }
        self.observers.get_mut(id).map(|o| &mut o.sync)
    }

    pub(super) fn recipient_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.players.keys().cloned().collect();
        ids.extend(self.observers.keys().cloned());
        ids
    }

    pub(super) fn any_socket_open(&self) -> bool {
        self.players.values().any(|p| p.out.is_some())
            || self.observers.values().any(|o| o.out.is_some())
    }

    /// Resting board only. In-progress grabs stay on the hold trajectory and
    /// are not part of the document.
    pub fn save_document(&self) -> Result<String, String> {
        crate::game::save::document_from_board(&self.setup, self.cols, self.rows, &self.board)
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
