//! Authoritative motion policy for downlink ticks (see `game.v1.WorldSyncProfile`).
//!
//! - **Repaired**: server trajectory integration, ingress parking, presentation delay.
//! - **Relay**: last client sample per stream, no integration — observers paint wire poses.

use crate::proto::game::v1::WorldSyncProfile;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncProfile {
    Repaired,
    Relay,
}

impl SyncProfile {
    pub fn parse_env(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "relay" | "raw" => Self::Relay,
            _ => Self::Repaired,
        }
    }

    pub fn to_proto(self) -> WorldSyncProfile {
        match self {
            Self::Repaired => WorldSyncProfile::Repaired,
            Self::Relay => WorldSyncProfile::Relay,
        }
    }
}
