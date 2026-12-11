//! FIFO delayed egress for `NETWORK_GLITCH_*`: never block producers on `sleep`.
//!
//! Frames are accepted immediately (unbounded upstream); each payload is delivered
//! after its sampled one-way delay, in enqueue order (no reordering within a stream).

use bytes::Bytes;
use std::collections::VecDeque;
use tokio::time::Instant;
use tracing::debug;

use crate::game::framing::encode_frame;
use crate::network_glitch::{NetworkGlitch, OutboundPlan};
use crate::proto::game::v1::StreamFrame;

struct Scheduled {
    deliver_at: Instant,
    bytes: Bytes,
}

/// Per-stream FIFO delay pipe (one play input or world leg).
pub struct GlitchOutboundPipe {
    glitch: NetworkGlitch,
    label: &'static str,
    pending: VecDeque<Scheduled>,
}

impl GlitchOutboundPipe {
    pub fn new(glitch: NetworkGlitch, label: &'static str) -> Self {
        Self {
            glitch,
            label,
            pending: VecDeque::new(),
        }
    }

    pub fn is_idle(&self) -> bool {
        self.pending.is_empty()
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.pending.front().map(|s| s.deliver_at)
    }

    pub fn enqueue_bytes(&mut self, bytes: Bytes) {
        if !self.glitch.enabled() {
            self.pending.push_back(Scheduled {
                deliver_at: Instant::now(),
                bytes,
            });
            return;
        }
        let plan = self.glitch.decide_outbound(self.label);
        match plan {
            OutboundPlan::Drop => {
                debug!(label = self.label, "outbound drop (network glitch)");
            }
            OutboundPlan::Once => self.schedule(bytes),
            OutboundPlan::Twice => {
                debug!(label = self.label, "outbound duplicate (network glitch)");
                self.schedule(bytes.clone());
                self.schedule(bytes);
            }
        }
    }

    pub fn enqueue_frame(&mut self, frame: StreamFrame) {
        self.enqueue_bytes(encode_frame(&frame));
    }

    fn schedule(&mut self, bytes: Bytes) {
        let delay = self.glitch.sample_delay();
        self.pending.push_back(Scheduled {
            deliver_at: Instant::now() + delay,
            bytes,
        });
    }

    /// Next payload whose deadline has passed, if any (FIFO).
    pub fn pop_ready(&mut self) -> Option<Bytes> {
        let now = Instant::now();
        if self.pending.front().is_some_and(|h| h.deliver_at <= now) {
            self.pending.pop_front().map(|s| s.bytes)
        } else {
            None
        }
    }

    pub fn clear(&mut self) {
        self.pending.clear();
    }
}
