//! Per-packet delay for `NETWORK_GLITCH_*`. Producers are never blocked on `sleep`.
//!
//! Each payload is stamped when it is received or enqueued and released at
//! `stamp + one sampled delay`. A later packet does not wait for an earlier
//! packet's timer to finish, and the read loop must not sleep inside the
//! socket arm. Jitter can reorder two packets when the gap between them is
//! smaller than the jitter window; equal deadlines keep enqueue order.
//!
//! WebTransport datagram pipes may discard a payload. Reliable QUIC streams
//! and WebSocket pipes delay and may duplicate, and never drop.

use std::cmp::Ordering;
use std::collections::BinaryHeap;

use bytes::Bytes;
use tokio::time::Instant;
use tracing::debug;

use crate::game::framing::encode_frame;
use crate::network_glitch::{NetworkGlitch, OutboundPlan};
use crate::proto::game::v1::StreamFrame;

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

/// Per-direction outbound delay (one play input, world, or motion leg).
pub struct GlitchOutboundPipe {
    glitch: NetworkGlitch,
    label: &'static str,
    queue: GlitchDelayQueue<Bytes>,
    allow_drop: bool,
}

impl GlitchOutboundPipe {
    /// WebSocket: delay and duplicate only.
    pub fn reliable(glitch: NetworkGlitch, label: &'static str) -> Self {
        Self::open(glitch, label, false)
    }

    /// WebTransport datagrams: delay, duplicate, and silent drop.
    pub fn lossy(glitch: NetworkGlitch, label: &'static str) -> Self {
        Self::open(glitch, label, true)
    }

    fn open(glitch: NetworkGlitch, label: &'static str, allow_drop: bool) -> Self {
        Self {
            glitch,
            label,
            queue: GlitchDelayQueue::new(),
            allow_drop,
        }
    }

    pub fn is_idle(&self) -> bool {
        self.queue.is_empty()
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.queue.next_deadline()
    }

    pub fn enqueue_bytes(&mut self, bytes: Bytes) {
        let now = Instant::now();
        if !self.glitch.enabled() {
            self.queue.push_at(bytes, now);
            return;
        }
        match self.glitch.decide_outbound(self.label, self.allow_drop) {
            OutboundPlan::Drop => {
                debug!(label = self.label, "outbound drop (network glitch)");
            }
            OutboundPlan::Once => {
                self.queue.push_at(bytes, now + self.glitch.sample_delay());
            }
            OutboundPlan::Twice => {
                debug!(label = self.label, "outbound duplicate (network glitch)");
                let first = self.glitch.sample_delay();
                let extra = self.glitch.sample_delay();
                self.queue.push_at(bytes.clone(), now + first);
                self.queue.push_at(bytes, now + first + extra);
            }
        }
    }

    pub fn enqueue_frame(&mut self, frame: StreamFrame) {
        self.enqueue_bytes(encode_frame(&frame));
    }

    /// Next payload whose own deadline has passed, if any.
    pub fn pop_ready(&mut self) -> Option<Bytes> {
        self.queue.pop_ready()
    }

    pub fn clear(&mut self) {
        self.queue.clear();
    }
}

/// Inbound delay. Call [`GlitchInboundQueue::accept`] from the read arm with no
/// sleep; release due payloads from a deadline branch of the same `select`.
pub struct GlitchInboundQueue<T> {
    glitch: NetworkGlitch,
    label: &'static str,
    queue: GlitchDelayQueue<T>,
    allow_drop: bool,
}

impl<T> GlitchInboundQueue<T> {
    /// Reliable QUIC streams and WebSocket: delay and duplicate, never drop.
    pub fn reliable(glitch: NetworkGlitch, label: &'static str) -> Self {
        Self::open(glitch, label, false)
    }

    /// WebTransport datagrams: delay, duplicate, and silent drop.
    pub fn lossy(glitch: NetworkGlitch, label: &'static str) -> Self {
        Self::open(glitch, label, true)
    }

    fn open(glitch: NetworkGlitch, label: &'static str, allow_drop: bool) -> Self {
        Self {
            glitch,
            label,
            queue: GlitchDelayQueue::new(),
            allow_drop,
        }
    }

    pub fn is_idle(&self) -> bool {
        self.queue.is_empty()
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.queue.next_deadline()
    }

    pub fn pop_ready(&mut self) -> Option<T> {
        self.queue.pop_ready()
    }
}

impl<T: Clone> GlitchInboundQueue<T> {
    /// Stamp `item` now. A duplicate is a second copy one extra sampled delay
    /// after this payload's own release time, not after some other packet.
    pub fn accept(&mut self, item: T) {
        let now = Instant::now();
        if !self.glitch.enabled() {
            self.queue.push_at(item, now);
            return;
        }
        match self.glitch.decide_outbound(self.label, self.allow_drop) {
            OutboundPlan::Drop => {
                debug!(label = self.label, "inbound drop (network glitch)");
            }
            OutboundPlan::Once => {
                self.queue.push_at(item, now + self.glitch.sample_delay());
            }
            OutboundPlan::Twice => {
                debug!(label = self.label, "inbound duplicate (network glitch)");
                let first = self.glitch.sample_delay();
                let extra = self.glitch.sample_delay();
                self.queue.push_at(item.clone(), now + first);
                self.queue.push_at(item, now + first + extra);
            }
        }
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
