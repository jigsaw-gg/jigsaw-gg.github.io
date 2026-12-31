//! Shared room state: board, holdings, players, and vote/session fields.

use std::collections::{HashMap, VecDeque};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use super::merge_commit::CommittedMerge;
use bytes::Bytes;
use tokio::sync::mpsc;

use crate::game::grid::initial_board;
use crate::game::motion::Trajectory;
use crate::game::pose_delta::RecipientSync;
use crate::game::scenario::ScenarioDriver;
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{
    BoardSnapshot, MotionSample, PuzzleSetup, StreamFrame, TransportKind, UntangleVoteConfig,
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

pub(in crate::game::room) struct Hold {
    pub(in crate::game::room) player_id: String,
    pub(in crate::game::room) anchor_piece_index: u32,
    pub(in crate::game::room) group_id: u32,
    pub(in crate::game::room) members: Vec<u32>,
    pub(in crate::game::room) held_since_ms: i64,
}

pub(in crate::game::room) struct PlayerRuntime {
    pub(in crate::game::room) display_name: String,
    pub(in crate::game::room) online: bool,
    /// Accepted merges by this player. Each join counts as one.
    pub(in crate::game::room) connections: u32,
    /// Scripted remote pointer. No socket; ignored by heartbeat and empty-room.
    pub(in crate::game::room) bot: bool,
    pub(in crate::game::room) last_seen: Instant,
    pub(in crate::game::room) last_seq: u64,
    /// CursorUpdate / MoveHeld only. Independent of `last_seq` so a datagram
    /// cannot retire a claim that is still in flight on the reliable stream.
    pub(in crate::game::room) last_motion_seq: u64,
    pub(in crate::game::room) cursor: Trajectory,
    pub(in crate::game::room) held: Trajectory,
    /// Last cursor sample in relay profile (no server integration).
    pub(in crate::game::room) relay_cursor: Option<MotionSample>,
    pub(in crate::game::room) relay_held: Option<MotionSample>,
    pub(in crate::game::room) out: Option<PlayerOut>,
    pub(in crate::game::room) conn_id: u64,
    pub(in crate::game::room) wants_resync: bool,
    /// Sparse PoseFanout packet ids and fingerprints for this recipient.
    pub(in crate::game::room) sync: RecipientSync,
}

/// Passive watcher. Receives ticks and presence; not listed as a player.
pub(in crate::game::room) struct ObserverRuntime {
    pub(in crate::game::room) last_seen: Instant,
    pub(in crate::game::room) last_seq: u64,
    pub(in crate::game::room) out: Option<PlayerOut>,
    pub(in crate::game::room) conn_id: u64,
    pub(in crate::game::room) wants_resync: bool,
    pub(in crate::game::room) sync: RecipientSync,
}

pub struct RoomState {
    pub game_id: String,
    pub(in crate::game::room) setup: PuzzleSetup,
    pub(in crate::game::room) cols: u32,
    pub(in crate::game::room) rows: u32,
    pub(in crate::game::room) cell_w: f32,
    pub(in crate::game::room) cell_h: f32,
    pub board: BoardSnapshot,
    pub(in crate::game::room) holdings: HashMap<u32, Hold>,
    pub(in crate::game::room) players: HashMap<String, PlayerRuntime>,
    pub(in crate::game::room) observers: HashMap<String, ObserverRuntime>,
    /// Last non-empty display name for each player id. Survives an explicit
    /// leave so a play attach that races the next JoinGame still has the name.
    pub(in crate::game::room) known_display_names: HashMap<String, String>,
    pub(in crate::game::room) tick_id: u64,
    pub(in crate::game::room) server_seq: u64,
    pub(in crate::game::room) empty_since: Option<Instant>,
    pub(in crate::game::room) session_started_at: Instant,
    pub(in crate::game::room) presentation_delay_ms: u32,
    pub(in crate::game::room) sync_profile: SyncProfile,
    /// Rate-limit pose-only ticks between board ticks (both profiles).
    pub(in crate::game::room) relay_last_pose_push: Option<Instant>,
    /// When false, rely on the room ticker only (keeps world rate sane under NETWORK_GLITCH).
    pub(in crate::game::room) relay_extra_pose_ticks: bool,
    /// Scenario applies cursor and held, then pushes one pose for the pair.
    pub(in crate::game::room) pose_push_deferred: bool,
    pub(in crate::game::room) scenario: Option<ScenarioDriver>,
    /// While set, pose fanout is skipped. The reliable board tick still goes out.
    pub(in crate::game::room) scenario_drop_until: Option<Instant>,
    /// Scenario 6: refuse new WebTransport play attaches.
    pub refuse_webtransport: bool,
    /// Scenarios 7 and 8: keep sockets, send no world ticks.
    pub(in crate::game::room) scenario_silent: bool,
    /// Board frozen at silence start, used for Welcome during downtime.
    pub(in crate::game::room) silence_board: Option<BoardSnapshot>,
    /// Accepted joins, oldest first. A later MergeGroups that still names a
    /// group these commits already changed is rejected and does not apply.
    pub(in crate::game::room) committed_merges: VecDeque<CommittedMerge>,
    pub creator_player_id: String,
    /// Name from CreateGame. Used when the creator connects without one.
    pub creator_display_name: String,
    pub untangle_config: UntangleVoteConfig,
    pub untangle_vote: super::untangle_vote::UntangleVoteState,
    pub(in crate::game::room) untangle_seq: u64,
    /// In-flight untangle motion. `None` when the board is idle.
    pub untangle_anim: Option<super::untangle_anim::UntangleAnim>,
    pub fix_edge_vote: super::fix_edge_vote::FixEdgeVoteState,
    pub(in crate::game::room) fix_edge_seq: u64,
    /// Completing player waiting for the other vote to finish.
    pub(in crate::game::room) pending_fix_edge_initiator: String,
    /// Automatic fix-edge voting may start only once per room.
    pub(in crate::game::room) fix_edge_autostart_used: bool,
    pub release_hold_vote: super::release_hold_vote::ReleaseHoldVoteState,
    pub(in crate::game::room) release_hold_seq: u64,
    /// Set once the assembled board is upright. Piece mutations are ignored.
    pub won: bool,
    /// Dedup key for the last emitted `board_gap` span.
    pub(in crate::game::room) last_board_gap_key: String,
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
            untangle_config: super::untangle_vote::default_config(),
            untangle_vote: super::untangle_vote::UntangleVoteState::default(),
            untangle_seq: 0,
            untangle_anim: None,
            fix_edge_vote: super::fix_edge_vote::FixEdgeVoteState::default(),
            fix_edge_seq: 0,
            pending_fix_edge_initiator: String::new(),
            fix_edge_autostart_used: false,
            release_hold_vote: super::release_hold_vote::ReleaseHoldVoteState::default(),
            release_hold_seq: 0,
            won: false,
            last_board_gap_key: String::new(),
        }
    }
}

pub(in crate::game::room) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
