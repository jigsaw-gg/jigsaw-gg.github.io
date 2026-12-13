use std::cmp::Ordering;
use std::collections::BinaryHeap;

use tokio::time::Instant;

struct Scheduled<T> {
    deliver_at: Instant,
    seq: u64,
    item: T,
}

impl<T> PartialEq for Scheduled<T> {
    fn eq(&self, other: &Self) -> bool {
        self.deliver_at == other.deliver_at && self.seq == other.seq
    }
}

impl<T> Eq for Scheduled<T> {}

impl<T> PartialOrd for Scheduled<T> {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Earliest deadline first. Equal deadlines keep enqueue order (`seq`).
impl<T> Ord for Scheduled<T> {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .deliver_at
            .cmp(&self.deliver_at)
            .then_with(|| other.seq.cmp(&self.seq))
    }
}

/// Min-deadline queue. Release time is chosen per item, not "after the previous pop".
pub struct GlitchDelayQueue<T> {
    pending: BinaryHeap<Scheduled<T>>,
    next_seq: u64,
}

impl<T> GlitchDelayQueue<T> {
    pub fn new() -> Self {
        Self {
            pending: BinaryHeap::new(),
            next_seq: 0,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.pending.is_empty()
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.pending.peek().map(|s| s.deliver_at)
    }

    pub fn push_at(&mut self, item: T, deliver_at: Instant) {
        let seq = self.next_seq;
        self.next_seq = self.next_seq.wrapping_add(1);
        self.pending.push(Scheduled {
            deliver_at,
            seq,
            item,
        });
    }

    /// Earliest item whose deadline is at or before `now`, if any.
    pub fn pop_ready_at(&mut self, now: Instant) -> Option<T> {
        if self
            .pending
            .peek()
            .is_some_and(|head| head.deliver_at <= now)
        {
            self.pending.pop().map(|s| s.item)
        } else {
            None
        }
    }

    pub fn pop_ready(&mut self) -> Option<T> {
        self.pop_ready_at(Instant::now())
    }

    pub fn clear(&mut self) {
        self.pending.clear();
    }
}

impl<T> Default for GlitchDelayQueue<T> {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn each_tick_keeps_its_own_delay() {
        // 10 Hz. Delays are the user's example: 80, 90, 80, 65 ms.
        let t0 = Instant::now();
        let mut q = GlitchDelayQueue::new();
        q.push_at(1, t0 + Duration::from_millis(80));
        q.push_at(2, t0 + Duration::from_millis(190));
        q.push_at(3, t0 + Duration::from_millis(280));
        q.push_at(4, t0 + Duration::from_millis(365));

        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(79)), None);
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(80)), Some(1));
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(100)), None);
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(190)), Some(2));
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(280)), Some(3));
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(365)), Some(4));
        assert!(q.is_empty());
    }

    #[test]
    fn fast_packets_are_not_serialized_behind_each_other() {
        // Sent 8 ms apart, each delayed 80 ms from its own arrival.
        // A sleep-in-the-read-loop would release them at 80, 160, 240.
        let t0 = Instant::now();
        let mut q = GlitchDelayQueue::new();
        q.push_at("a", t0 + Duration::from_millis(80));
        q.push_at("b", t0 + Duration::from_millis(88));
        q.push_at("c", t0 + Duration::from_millis(96));

        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(80)), Some("a"));
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(88)), Some("b"));
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(96)), Some("c"));
    }

    #[test]
    fn earlier_deadline_is_not_held_behind_an_older_packet() {
        let t0 = Instant::now();
        let mut q = GlitchDelayQueue::new();
        q.push_at("slow", t0 + Duration::from_millis(100));
        q.push_at("fast", t0 + Duration::from_millis(30));

        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(30)), Some("fast"));
        assert_eq!(q.pop_ready_at(t0 + Duration::from_millis(30)), None);
        assert_eq!(
            q.pop_ready_at(t0 + Duration::from_millis(100)),
            Some("slow")
        );
    }

    #[test]
    fn equal_deadlines_keep_enqueue_order() {
        let t0 = Instant::now();
        let mut q = GlitchDelayQueue::new();
        q.push_at(1, t0);
        q.push_at(2, t0);
        q.push_at(3, t0);
        assert_eq!(q.pop_ready_at(t0), Some(1));
        assert_eq!(q.pop_ready_at(t0), Some(2));
        assert_eq!(q.pop_ready_at(t0), Some(3));
    }
}
