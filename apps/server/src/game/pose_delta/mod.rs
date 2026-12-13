//! Sparse per-recipient PoseFanout datagrams.
//!
//! A packet lists only players whose broadcast pose changed since the previous
//! packet to that client. The packet log records those ids so a later
//! GetMissingUpdates can skip players a newer received packet already replaced.

mod fingerprint;

use std::collections::HashMap;

use prost::Message;

use crate::game::packet_log::{ObjectKey, PacketLog};
use crate::proto::game::v1::{MotionDatagram, PlayerPose, PoseFanout, motion_datagram};
use fingerprint::take_changes;

/// Stay under a typical QUIC datagram budget.
const MAX_POSE_DATAGRAM: usize = 1000;

/// Fingerprints of poses this recipient has already been sent, plus the packet log.
#[derive(Debug)]
pub struct RecipientSync {
    next_id: u64,
    log: PacketLog,
    poses: HashMap<String, fingerprint::PoseFp>,
}

impl Default for RecipientSync {
    fn default() -> Self {
        Self {
            next_id: 1,
            log: PacketLog::default(),
            poses: HashMap::new(),
        }
    }
}

impl RecipientSync {
    /// Next diff emits every current pose again. Packet ids keep climbing.
    pub fn forget_content_fingerprints(&mut self) {
        self.poses.clear();
    }

    pub fn last_sent(&self) -> u64 {
        self.next_id.saturating_sub(1)
    }

    /// Changed poses, possibly split so each datagram stays under the budget.
    /// `allow_empty` emits a keepalive (and consumes an id) when nothing changed.
    pub fn packets_from(
        &mut self,
        poses: &[PlayerPose],
        allow_empty: bool,
    ) -> Vec<(u64, Vec<PlayerPose>)> {
        let changed = take_changes(&mut self.poses, poses);
        self.pack(changed, allow_empty)
    }

    pub fn stale_player_ids(&self, earliest: u64, latest: u64, missing: &[u64]) -> Vec<String> {
        let live: Vec<ObjectKey> = self
            .poses
            .keys()
            .map(|id| ObjectKey::Player(id.clone()))
            .collect();
        self.log
            .stale_objects(earliest, latest, missing, &live)
            .into_iter()
            .map(|key| match key {
                ObjectKey::Player(id) => id,
            })
            .collect()
    }

    fn pack(&mut self, changed: Vec<PlayerPose>, allow_empty: bool) -> Vec<(u64, Vec<PlayerPose>)> {
        if changed.is_empty() {
            if !allow_empty {
                return Vec::new();
            }
            let id = self.alloc(Vec::new());
            return vec![(id, Vec::new())];
        }
        let mut out = Vec::new();
        let mut batch: Vec<PlayerPose> = Vec::new();
        for pose in changed {
            if !batch.is_empty() {
                let mut trial = batch.clone();
                trial.push(pose.clone());
                if datagram_len(self.next_id, &trial) > MAX_POSE_DATAGRAM {
                    out.push(self.finish_batch(std::mem::take(&mut batch)));
                }
            }
            batch.push(pose);
        }
        if !batch.is_empty() {
            out.push(self.finish_batch(batch));
        }
        out
    }

    fn finish_batch(&mut self, players: Vec<PlayerPose>) -> (u64, Vec<PlayerPose>) {
        let keys = players
            .iter()
            .map(|pose| ObjectKey::Player(pose.player_id.clone()))
            .collect();
        let id = self.alloc(keys);
        (id, players)
    }

    fn alloc(&mut self, keys: Vec<ObjectKey>) -> u64 {
        let id = self.next_id;
        self.next_id = self.next_id.saturating_add(1);
        self.log.push(id, keys);
        id
    }
}

fn datagram_len(packet_id: u64, players: &[PlayerPose]) -> usize {
    let datagram = MotionDatagram {
        seq: packet_id,
        time_ms: 1 << 52,
        body: Some(motion_datagram::Body::Poses(PoseFanout {
            tick_id: packet_id,
            board_rev: 1,
            players: players.to_vec(),
            packet_id,
        })),
    };
    datagram.encoded_len()
}

#[cfg(test)]
mod tests {
    use super::RecipientSync;
    use crate::proto::game::v1::{MotionSample, PlayerPose};

    fn sample_pose(id: &str, x_q: i32) -> PlayerPose {
        PlayerPose {
            player_id: id.into(),
            cursor: Some(MotionSample {
                x_q,
                absolute: true,
                ..Default::default()
            }),
            held: Some(MotionSample {
                hide: true,
                ..Default::default()
            }),
            ..Default::default()
        }
    }

    #[test]
    fn identical_second_pose_emits_nothing() {
        let pose = sample_pose("X", 10);
        let mut sync = RecipientSync::default();
        let first = sync.packets_from(std::slice::from_ref(&pose), false);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].0, 1);
        assert_eq!(first[0].1.len(), 1);
        assert!(
            sync.packets_from(std::slice::from_ref(&pose), false)
                .is_empty()
        );
        assert_eq!(sync.last_sent(), 1);
    }

    #[test]
    fn only_the_player_that_moved_is_listed() {
        let mut moved = sample_pose("X", 1);
        let still = sample_pose("Y", 2);
        let mut sync = RecipientSync::default();
        sync.packets_from(&[moved.clone(), still.clone()], false);
        moved.cursor.as_mut().unwrap().x_q = 99;
        let next = sync.packets_from(&[moved, still], false);
        assert_eq!(next.len(), 1);
        assert_eq!(next[0].1.len(), 1);
        assert_eq!(next[0].1[0].player_id, "X");
    }

    #[test]
    fn empty_keepalive_consumes_an_id() {
        let pose = sample_pose("X", 4);
        let mut sync = RecipientSync::default();
        sync.packets_from(std::slice::from_ref(&pose), false);
        let keep = sync.packets_from(std::slice::from_ref(&pose), true);
        assert_eq!(keep.len(), 1);
        assert!(keep[0].1.is_empty());
        assert_eq!(keep[0].0, 2);
    }

    #[test]
    fn departed_player_is_hidden_once() {
        let x = sample_pose("X", 1);
        let y = sample_pose("Y", 2);
        let mut sync = RecipientSync::default();
        sync.packets_from(&[x, y.clone()], false);
        let next = sync.packets_from(std::slice::from_ref(&y), false);
        assert_eq!(next[0].1.len(), 1);
        assert_eq!(next[0].1[0].player_id, "X");
        assert!(next[0].1[0].cursor.as_ref().is_some_and(|c| c.hide));
        assert!(
            sync.packets_from(std::slice::from_ref(&y), false)
                .is_empty()
        );
    }
}
