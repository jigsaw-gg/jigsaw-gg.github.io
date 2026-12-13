//! Per-recipient history of which players each PoseFanout carried.
//!
//! Gap repair does not replay lost datagrams. It asks: for each player that
//! appeared in a missing packet, is that player's newest update at or below
//! the client's latest received packet still one of the holes? If a later
//! packet the client has already superseded it, the player is left out.

use std::collections::{HashSet, VecDeque};

/// How far back a recipient's packet log is retained (~50s at 20 Hz).
const PACKET_LOG_CAP: usize = 1024;

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ObjectKey {
    Player(String),
}

#[derive(Clone, Debug)]
struct LoggedPacket {
    id: u64,
    keys: Vec<ObjectKey>,
}

#[derive(Debug, Default)]
pub struct PacketLog {
    packets: VecDeque<LoggedPacket>,
}

impl PacketLog {
    pub fn push(&mut self, id: u64, keys: Vec<ObjectKey>) {
        if id == 0 {
            return;
        }
        self.packets.push_back(LoggedPacket { id, keys });
        while self.packets.len() > PACKET_LOG_CAP {
            self.packets.pop_front();
        }
    }

    pub fn oldest_id(&self) -> Option<u64> {
        self.packets.front().map(|p| p.id)
    }

    /// Players whose latest update at or below `latest` is not a packet the
    /// client possesses.
    ///
    /// `live` is the set of players that exist now. It is consulted only when
    /// a missing packet has already fallen out of the log (its contents are
    /// unknown, so any player we cannot prove is fresh is included).
    pub fn stale_objects(
        &self,
        earliest: u64,
        latest: u64,
        missing: &[u64],
        live: &[ObjectKey],
    ) -> Vec<ObjectKey> {
        if latest == 0 {
            return Vec::new();
        }
        let missing_set: HashSet<u64> = missing
            .iter()
            .copied()
            .filter(|id| *id > 0 && *id <= latest && *id != latest)
            .collect();

        let mut forgotten = false;
        let mut seeds: HashSet<ObjectKey> = HashSet::new();
        for id in &missing_set {
            match self.packets.iter().find(|p| p.id == *id) {
                Some(packet) => seeds.extend(packet.keys.iter().cloned()),
                None => forgotten = true,
            }
        }
        if forgotten || earliest == 0 {
            seeds.extend(live.iter().cloned());
        }

        let mut out: Vec<ObjectKey> = seeds
            .into_iter()
            .filter(|key| self.needs_refresh(key, earliest, latest, &missing_set))
            .collect();
        out.sort();
        out
    }

    fn newest_at_or_before(&self, key: &ObjectKey, latest: u64) -> Option<u64> {
        self.packets
            .iter()
            .rev()
            .find(|p| p.id <= latest && p.keys.iter().any(|k| k == key))
            .map(|p| p.id)
    }

    fn needs_refresh(
        &self,
        key: &ObjectKey,
        earliest: u64,
        latest: u64,
        missing: &HashSet<u64>,
    ) -> bool {
        match self.newest_at_or_before(key, latest) {
            Some(last) if last < earliest => false,
            Some(last) => !client_has(last, earliest, latest, missing),
            None => {
                if earliest == 0 {
                    return true;
                }
                self.oldest_id()
                    .is_none_or(|oldest| missing.iter().any(|id| *id < oldest))
            }
        }
    }
}

/// `earliest == 0` claims only `latest` (hole-list overflow). Otherwise the
/// client has every id in `[earliest, latest]` except `missing`.
fn client_has(id: u64, earliest: u64, latest: u64, missing: &HashSet<u64>) -> bool {
    if id == 0 || id > latest || missing.contains(&id) {
        return false;
    }
    if earliest == 0 {
        return id == latest;
    }
    id >= earliest
}

#[cfg(test)]
mod tests {
    use super::{ObjectKey, PacketLog};

    fn player(id: &str) -> ObjectKey {
        ObjectKey::Player(id.to_string())
    }

    /// Received 90..=101 and 104. 102 moved X, 103 moved X and Y, 104 moved Y.
    #[test]
    fn superseded_object_is_not_resent() {
        let mut log = PacketLog::default();
        log.push(102, vec![player("X")]);
        log.push(103, vec![player("X"), player("Y")]);
        log.push(104, vec![player("Y")]);

        let stale = log.stale_objects(90, 104, &[102, 103], &[]);
        assert_eq!(stale, vec![player("X")]);
    }

    #[test]
    fn both_objects_when_neither_was_superseded() {
        let mut log = PacketLog::default();
        log.push(102, vec![player("X")]);
        log.push(103, vec![player("X"), player("Y")]);
        log.push(104, Vec::new());

        let stale = log.stale_objects(90, 104, &[102, 103], &[]);
        assert_eq!(stale, vec![player("X"), player("Y")]);
    }

    #[test]
    fn update_before_the_claimed_window_is_kept() {
        let mut log = PacketLog::default();
        log.push(80, vec![player("Z")]);
        log.push(102, vec![player("X")]);
        log.push(104, vec![player("Y")]);

        let stale = log.stale_objects(90, 104, &[102, 103], &[]);
        assert_eq!(stale, vec![player("X")]);
    }

    #[test]
    fn empty_keepalive_does_not_refresh_objects() {
        let mut log = PacketLog::default();
        log.push(102, vec![player("X")]);
        log.push(103, Vec::new());

        let stale = log.stale_objects(90, 103, &[103], &[]);
        assert!(stale.is_empty());
    }

    #[test]
    fn forgotten_hole_refreshes_objects_not_proven_fresh() {
        let mut log = PacketLog::default();
        log.push(104, vec![player("Y")]);
        let live = vec![player("X"), player("Y")];

        let stale = log.stale_objects(90, 104, &[102], &live);
        assert_eq!(stale, vec![player("X")]);
    }

    #[test]
    fn earliest_zero_claims_only_the_latest_packet() {
        let mut log = PacketLog::default();
        log.push(102, vec![player("X")]);
        log.push(104, vec![player("Y")]);

        let stale = log.stale_objects(0, 104, &[], &[player("X"), player("Y")]);
        assert_eq!(stale, vec![player("X")]);
    }
}
