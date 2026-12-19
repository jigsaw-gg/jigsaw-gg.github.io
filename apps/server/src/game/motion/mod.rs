//! Server-side motion repair (Hermite-ish integrate + blend on gaps).
//!
//! Ingest honors [`MotionSample`] wire semantics from `game.proto`:
//! - `absolute=true` (or `anchor`) → world-table pose
//! - `absolute=false` → delta from the last accepted knot on this trajectory
//! - relative with no prior basis → ignored
//! - `hide=true` clears the trajectory (not a pose at 0,0)
//!
//! Tick / downlink samples from [`Trajectory::to_sample`] are always absolute.

use crate::game::constants::{CORRECTION_MAX_MS, CORRECTION_MIN_MS, MOTION_Q};
use crate::proto::game::v1::MotionSample;

mod integrate;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone)]
pub struct Trajectory {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub ax: f32,
    pub ay: f32,
    pub t_ms: f64,
    pub hide: bool,
    pub has_sample: bool,
    /// Last accepted knot world pose (basis for relative samples).
    basis_x: f32,
    basis_y: f32,
    correction: Option<Correction>,
    last_ingress_ms: f64,
    /// World pose at the last accepted client knot (basis for parking).
    ingress_x: f32,
    ingress_y: f32,
    /// `MotionSample.client_time_ms` of the knot just accepted. 0 when the
    /// pose has no mover clock (hide, or `snap_absolute`).
    knot_client_time_ms: u32,
}

#[derive(Debug, Clone)]
struct Correction {
    start_x: f32,
    start_y: f32,
    start_vx: f32,
    start_vy: f32,
    target_x: f32,
    target_y: f32,
    target_vx: f32,
    target_vy: f32,
    start_t_ms: f64,
    duration_ms: f32,
    hide: bool,
}

impl Default for Trajectory {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            vx: 0.0,
            vy: 0.0,
            ax: 0.0,
            ay: 0.0,
            t_ms: 0.0,
            hide: true,
            has_sample: false,
            basis_x: 0.0,
            basis_y: 0.0,
            correction: None,
            last_ingress_ms: 0.0,
            ingress_x: 0.0,
            ingress_y: 0.0,
            knot_client_time_ms: 0,
        }
    }
}

impl Trajectory {
    /// Exact world pose, no blend and no mover clock. Not a client sample.
    #[cfg(test)]
    pub fn snap_absolute(
        &mut self,
        x: f32,
        y: f32,
        vx: f32,
        vy: f32,
        server_now_ms: f64,
    ) -> MotionSample {
        self.x = x;
        self.y = y;
        self.vx = vx;
        self.vy = vy;
        self.ax = 0.0;
        self.ay = 0.0;
        self.basis_x = x;
        self.basis_y = y;
        self.ingress_x = x;
        self.ingress_y = y;
        self.t_ms = server_now_ms;
        self.last_ingress_ms = server_now_ms;
        self.hide = false;
        self.has_sample = true;
        self.correction = None;
        // This pose did not come from a client knot.
        self.knot_client_time_ms = 0;
        self.to_sample()
    }

    pub fn push_sample(&mut self, sample: &MotionSample, server_now_ms: f64) {
        // Gap before this knot. A blend cannot finish inside `CORRECTION_MIN_MS`,
        // so a faster stream has to adopt the knot or the pose falls behind it.
        let since_prev_ms = server_now_ms - self.last_ingress_ms;
        self.last_ingress_ms = server_now_ms;
        // hide clears / conceals the trajectory; coordinates are not a world pose.
        if sample.hide {
            self.hide = true;
            self.has_sample = false;
            self.correction = None;
            self.vx = 0.0;
            self.vy = 0.0;
            self.ax = 0.0;
            self.ay = 0.0;
            self.t_ms = server_now_ms;
            self.knot_client_time_ms = 0;
            return;
        }

        // anchor implies absolute (exact pose).
        let absolute = sample.absolute || sample.anchor;
        // Relative with no prior basis is ignored (same as browser MotionTrack).
        if !absolute && !self.has_sample {
            return;
        }

        let qx = dequantize(sample.x_q);
        let qy = dequantize(sample.y_q);
        let vx = dequantize(sample.vx_q);
        let vy = dequantize(sample.vy_q);
        let ax = dequantize(sample.ax_q);
        let ay = dequantize(sample.ay_q);

        let (x, y) = if absolute {
            (qx, qy)
        } else {
            (self.basis_x + qx, self.basis_y + qy)
        };

        // Knot basis advances immediately; broadcast pose may blend toward it.
        // The clock moves with the knot just accepted, so a blend is not
        // still labeled with the knot it left.
        self.basis_x = x;
        self.basis_y = y;
        self.ingress_x = x;
        self.ingress_y = y;
        self.knot_client_time_ms = sample.client_time_ms;

        if !self.has_sample {
            self.x = x;
            self.y = y;
            self.vx = if sample.anchor { 0.0 } else { vx };
            self.vy = if sample.anchor { 0.0 } else { vy };
            self.ax = if sample.anchor { 0.0 } else { ax };
            self.ay = if sample.anchor { 0.0 } else { ay };
            self.t_ms = server_now_ms;
            self.hide = false;
            self.has_sample = true;
            self.correction = None;
            return;
        }

        // Advance prediction to now, then measure error vs resolved world target.
        self.advance_to(server_now_ms);
        let err_x = x - self.x;
        let err_y = y - self.y;
        let err = (err_x * err_x + err_y * err_y).sqrt();

        let continuous = since_prev_ms < f64::from(CORRECTION_MIN_MS);
        if err < 1.0 / MOTION_Q as f32 || sample.anchor || continuous {
            self.x = x;
            self.y = y;
            self.vx = if sample.anchor { 0.0 } else { vx };
            self.vy = if sample.anchor { 0.0 } else { vy };
            self.ax = if sample.anchor { 0.0 } else { ax };
            self.ay = if sample.anchor { 0.0 } else { ay };
            self.hide = false;
            self.correction = None;
            return;
        }

        let duration = (CORRECTION_MIN_MS + (err * 2.0).min(CORRECTION_MAX_MS - CORRECTION_MIN_MS))
            .clamp(CORRECTION_MIN_MS, CORRECTION_MAX_MS);
        self.correction = Some(Correction {
            start_x: self.x,
            start_y: self.y,
            start_vx: self.vx,
            start_vy: self.vy,
            target_x: x,
            target_y: y,
            target_vx: vx,
            target_vy: vy,
            start_t_ms: server_now_ms,
            duration_ms: duration,
            hide: false,
        });
        self.ax = ax;
        self.ay = ay;
        self.hide = false;
    }
}

fn quantize(px: f32) -> i32 {
    (px * MOTION_Q as f32).round() as i32
}

fn dequantize(q: i32) -> f32 {
    q as f32 / MOTION_Q as f32
}
