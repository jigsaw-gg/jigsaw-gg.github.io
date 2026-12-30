//! Live room: shared board + holdings + per-player streams + 10 Hz sim.

mod board_gap;
mod claim;
mod command;
mod fanout;
mod fix_edge_tally;
mod fix_edge_vote;
mod handle;
mod input;
mod merge;
mod merge_apply;
mod merge_commit;
mod merge_note;
mod pose;
mod release;
mod release_hold_tally;
mod release_hold_vote;
mod scenario;
mod sim;
mod snap;
mod state;
mod state_ops;
mod tick;
mod untangle_anim;
mod untangle_tally;
mod untangle_vote;
mod welcome;
mod win;

#[cfg(test)]
mod tests;

pub use handle::{AttachResult, RoomCommand, RoomHandle};
pub(in crate::game::room) use state::{Hold, ObserverRuntime, PlayerRuntime, now_ms};
pub use state::{PlayerOut, RoomState};
