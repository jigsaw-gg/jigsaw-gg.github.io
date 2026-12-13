use bytes::Bytes;
use tokio::time::Instant;
use tracing::debug;

use super::queue::GlitchDelayQueue;
use crate::game::framing::encode_frame;
use crate::network_glitch::{NetworkGlitch, OutboundPlan};
use crate::proto::game::v1::StreamFrame;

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
