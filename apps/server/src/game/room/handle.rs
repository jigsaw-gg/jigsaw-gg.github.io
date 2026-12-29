use std::sync::Arc;

use tokio::sync::{Mutex, mpsc, oneshot};

use super::sim::run_sim;
use super::{PlayerOut, RoomState};
use crate::game::constants::EMPTY_ROOM_GRACE;
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{BoardSnapshot, ClientEnvelope, PlayerInfo, PuzzleSetup, StreamFrame};

pub enum RoomCommand {
    /// Register a player from JoinGame before play streams connect.
    Register {
        player_id: String,
        display_name: String,
        reply: oneshot::Sender<()>,
    },
    Attach {
        player_id: String,
        display_name: String,
        out: PlayerOut,
        reply: oneshot::Sender<AttachResult>,
    },
    /// Watch the board without joining as a player.
    AttachObserver {
        observer_id: String,
        out: PlayerOut,
        reply: oneshot::Sender<AttachResult>,
    },
    Detach {
        player_id: String,
        explicit_leave: bool,
        /// Socket that is closing. Ignored when `explicit_leave` is set.
        conn_id: u64,
    },
    ClientInput {
        player_id: String,
        envelope: ClientEnvelope,
    },
}

pub struct AttachResult {
    pub welcome: StreamFrame,
    pub board: BoardSnapshot,
    pub players: Vec<PlayerInfo>,
}

pub struct RoomHandle {
    pub state: Arc<Mutex<RoomState>>,
    cmd_tx: mpsc::Sender<RoomCommand>,
}

impl RoomHandle {
    #[allow(clippy::too_many_arguments)]
    pub fn spawn(
        game_id: String,
        setup: PuzzleSetup,
        cols: u32,
        rows: u32,
        presentation_delay_ms: u32,
        sync_profile: SyncProfile,
        relay_extra_pose_ticks: bool,
        visual_scenario: i32,
        saved_board: Option<BoardSnapshot>,
        creator_player_id: String,
        creator_display_name: String,
    ) -> Arc<Self> {
        let mut state = RoomState::new(
            game_id.clone(),
            setup,
            cols,
            rows,
            presentation_delay_ms,
            sync_profile,
            relay_extra_pose_ticks,
            visual_scenario,
            creator_player_id,
        );
        state.creator_display_name = creator_display_name;
        if let Some(board) = saved_board {
            state.board = board;
        }
        let state = Arc::new(Mutex::new(state));
        let (cmd_tx, cmd_rx) = mpsc::channel(512);
        let handle = Arc::new(Self {
            state: state.clone(),
            cmd_tx,
        });
        tokio::spawn(async move {
            run_sim(game_id, state, cmd_rx).await;
        });
        handle
    }

    pub async fn register_player(
        &self,
        player_id: String,
        display_name: String,
    ) -> Result<(), String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(RoomCommand::Register {
                player_id,
                display_name,
                reply: reply_tx,
            })
            .await
            .map_err(|_| "room closed".to_string())?;
        reply_rx.await.map_err(|_| "room closed".to_string())
    }

    pub async fn attach(
        &self,
        player_id: String,
        display_name: String,
        out: PlayerOut,
    ) -> Result<AttachResult, String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(RoomCommand::Attach {
                player_id,
                display_name,
                out,
                reply: reply_tx,
            })
            .await
            .map_err(|_| "room closed".to_string())?;
        reply_rx.await.map_err(|_| "room closed".to_string())
    }

    pub async fn attach_observer(
        &self,
        observer_id: String,
        out: PlayerOut,
    ) -> Result<AttachResult, String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(RoomCommand::AttachObserver {
                observer_id,
                out,
                reply: reply_tx,
            })
            .await
            .map_err(|_| "room closed".to_string())?;
        reply_rx.await.map_err(|_| "room closed".to_string())
    }

    pub async fn detach(&self, player_id: &str, explicit_leave: bool, conn_id: u64) {
        let _ = self
            .cmd_tx
            .send(RoomCommand::Detach {
                player_id: player_id.to_string(),
                explicit_leave,
                conn_id,
            })
            .await;
    }

    pub async fn push_input(&self, player_id: &str, envelope: ClientEnvelope) {
        let _ = self
            .cmd_tx
            .send(RoomCommand::ClientInput {
                player_id: player_id.to_string(),
                envelope,
            })
            .await;
    }

    pub async fn board_snapshot(&self) -> BoardSnapshot {
        self.state.lock().await.board.clone()
    }

    pub async fn player_infos(&self) -> Vec<PlayerInfo> {
        self.state.lock().await.snapshot_players()
    }

    pub async fn should_destroy(&self) -> bool {
        let st = self.state.lock().await;
        match st.empty_since {
            Some(since) => since.elapsed() >= EMPTY_ROOM_GRACE,
            None => false,
        }
    }
}
