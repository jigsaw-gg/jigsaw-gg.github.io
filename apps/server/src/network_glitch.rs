//! Application-level network impairment.
//!
//! Latency is a one-way Rust delay on lobby HTTP, WebSocket, and WebTransport.
//! [`NETWORK_GLITCH_DROP_PERCENT`](crate::config::Config::network_glitch_drop_percent)
//! discards a datagram only (play motion and relay). Reliable QUIC streams,
//! WebSocket, and HTTP never drop:
//! TCP would retransmit, and the failure a caller could see is a stall that
//! ends in reset or timeout, which this server does not synthesize.
//!
//! Play and relay delay is applied in [`crate::glitch_egress`]: each packet is
//! released at `arrival + one sampled delay`, and the socket read loop does not
//! sleep. A later packet is not queued behind an earlier packet's timer.
//! Each lobby HTTP call sleeps once before the handler and once before the
//! response is written (one shot per request, not a byte stream). `/healthz`
//! is not delayed. Welcome on `/game` and WebSocket ping/pong are never impaired.

use crate::config::Config;
use rand::Rng;
use std::time::Duration;
use tracing::{debug, info};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutboundPlan {
    Drop,
    Once,
    Twice,
}

#[derive(Debug, Clone)]
pub struct NetworkGlitch {
    latency: Duration,
    jitter: Duration,
    drop_percent: f64,
    dup_percent: f64,
}

impl NetworkGlitch {
    pub fn from_config(config: &Config) -> anyhow::Result<Self> {
        validate_percent(
            "NETWORK_GLITCH_DROP_PERCENT",
            config.network_glitch_drop_percent,
        )?;
        validate_percent(
            "NETWORK_GLITCH_DUP_PERCENT",
            config.network_glitch_dup_percent,
        )?;

        let glitch = Self {
            latency: Duration::from_millis(config.network_glitch_latency_ms),
            jitter: Duration::from_millis(config.network_glitch_latency_jitter_ms),
            drop_percent: config.network_glitch_drop_percent,
            dup_percent: config.network_glitch_dup_percent,
        };

        if glitch.enabled() {
            info!(
                latency_ms = config.network_glitch_latency_ms,
                jitter_ms = config.network_glitch_latency_jitter_ms,
                drop_percent = glitch.drop_percent,
                dup_percent = glitch.dup_percent,
                "network glitch simulation enabled"
            );
        }

        Ok(glitch)
    }

    pub fn enabled(&self) -> bool {
        !self.latency.is_zero()
            || !self.jitter.is_zero()
            || self.drop_percent > 0.0
            || self.dup_percent > 0.0
    }

    /// One-shot delay for a single lobby HTTP request or response.
    /// Do not call this from a stream or datagram read loop — that serializes
    /// every following packet behind this sleep. Play and relay paths schedule
    /// through [`crate::glitch_egress`] instead.
    pub async fn delay_one_way(&self) {
        if !self.enabled() {
            return;
        }
        self.apply_delay().await;
    }

    /// Drop / duplicate rolls only (no delay — use [`crate::glitch_egress`]).
    /// `allow_drop` is set for WebTransport datagrams. Reliable streams and
    /// WebSocket pass `false`.
    pub fn decide_outbound(&self, label: &'static str, allow_drop: bool) -> OutboundPlan {
        if !self.enabled() {
            return OutboundPlan::Once;
        }
        if allow_drop && self.should_drop() {
            debug!(%label, "outbound drop (network glitch)");
            return OutboundPlan::Drop;
        }
        if self.should_duplicate() {
            OutboundPlan::Twice
        } else {
            OutboundPlan::Once
        }
    }

    pub fn sample_delay(&self) -> Duration {
        if self.latency.is_zero() && self.jitter.is_zero() {
            return Duration::ZERO;
        }

        let mean_ms = self.latency.as_secs_f64() * 1_000.0;
        let jitter_ms = self.jitter.as_secs_f64() * 1_000.0;
        let lo = (mean_ms - jitter_ms).max(0.0);
        let hi = mean_ms + jitter_ms;

        let ms = if (hi - lo).abs() < f64::EPSILON {
            lo
        } else {
            rand::rng().random_range(lo..=hi)
        };

        Duration::from_secs_f64(ms / 1_000.0)
    }

    fn should_drop(&self) -> bool {
        roll_percent(self.drop_percent)
    }

    fn should_duplicate(&self) -> bool {
        roll_percent(self.dup_percent)
    }

    async fn apply_delay(&self) {
        let delay = self.sample_delay();
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
    }
}

fn roll_percent(percent: f64) -> bool {
    percent > 0.0 && rand::rng().random_range(0.0..100.0) < percent
}

fn validate_percent(name: &str, value: f64) -> anyhow::Result<()> {
    if !(0.0..=100.0).contains(&value) || value.is_nan() {
        anyhow::bail!("{name} must be between 0 and 100 (got {value})");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn glitch(drop_percent: f64, dup_percent: f64) -> NetworkGlitch {
        NetworkGlitch {
            latency: Duration::ZERO,
            jitter: Duration::ZERO,
            drop_percent,
            dup_percent,
        }
    }

    #[test]
    fn reliable_outbound_never_drops() {
        let g = glitch(100.0, 0.0);
        for _ in 0..32 {
            assert_ne!(g.decide_outbound("ws", false), OutboundPlan::Drop);
            assert_eq!(g.decide_outbound("ws", false), OutboundPlan::Once);
        }
    }

    #[test]
    fn unreliable_outbound_always_drops_at_100() {
        let g = glitch(100.0, 100.0);
        assert_eq!(g.decide_outbound("wt", true), OutboundPlan::Drop);
    }

    #[test]
    fn zero_drop_never_discards() {
        let g = glitch(0.0, 0.0);
        assert_eq!(g.decide_outbound("wt", true), OutboundPlan::Once);
    }
}
