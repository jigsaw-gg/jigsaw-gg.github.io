use super::quantize;
use crate::game::constants::{MOTION_INGRESS_STALE_MS, TRAJECTORY_IDLE_CLAMP_MS};
use crate::proto::game::v1::MotionSample;

impl super::Trajectory {
    pub fn advance_to(&mut self, server_now_ms: f64) {
        if !self.has_sample {
            self.t_ms = server_now_ms;
            return;
        }

        let idle_ms = server_now_ms - self.last_ingress_ms;
        if idle_ms > TRAJECTORY_IDLE_CLAMP_MS {
            self.vx = 0.0;
            self.vy = 0.0;
            self.ax = 0.0;
            self.ay = 0.0;
            self.correction = None;
            self.t_ms = server_now_ms;
            return;
        }

        if let Some(corr) = self.correction.clone() {
            let elapsed = (server_now_ms - corr.start_t_ms) as f32;
            if elapsed >= corr.duration_ms {
                self.x = corr.target_x;
                self.y = corr.target_y;
                self.vx = corr.target_vx;
                self.vy = corr.target_vy;
                self.hide = corr.hide;
                self.correction = None;
                self.t_ms = server_now_ms;
            } else {
                let u = (elapsed / corr.duration_ms).clamp(0.0, 1.0);
                // Smoothstep blend of pose + velocity.
                let s = u * u * (3.0 - 2.0 * u);
                self.x = corr.start_x + (corr.target_x - corr.start_x) * s;
                self.y = corr.start_y + (corr.target_y - corr.start_y) * s;
                self.vx = corr.start_vx + (corr.target_vx - corr.start_vx) * s;
                self.vy = corr.start_vy + (corr.target_vy - corr.start_vy) * s;
                self.hide = corr.hide;
                self.t_ms = server_now_ms;
            }
            return;
        }

        let dt = ((server_now_ms - self.t_ms) / 1000.0).max(0.0) as f32;
        if dt <= 0.0 {
            return;
        }
        self.x += self.vx * dt + 0.5 * self.ax * dt * dt;
        self.y += self.vy * dt + 0.5 * self.ay * dt * dt;
        self.vx += self.ax * dt;
        self.vy += self.ay * dt;
        self.t_ms = server_now_ms;
    }

    pub fn to_sample(&self) -> MotionSample {
        MotionSample {
            hide: self.hide || !self.has_sample,
            anchor: false,
            absolute: true,
            x_q: quantize(self.x),
            y_q: quantize(self.y),
            dt_ms: 0,
            vx_q: quantize(self.vx),
            vy_q: quantize(self.vy),
            ax_q: quantize(self.ax),
            ay_q: quantize(self.ay),
            client_time_ms: if self.hide || !self.has_sample {
                0
            } else {
                self.knot_client_time_ms
            },
        }
    }

    /// Downlink pose with parking when mover ingress is stale (observer-safe).
    pub fn broadcast_sample(&self, server_now_ms: f64) -> (MotionSample, bool) {
        if !self.has_sample || self.hide {
            return (self.to_sample(), false);
        }
        let idle_ms = server_now_ms - self.last_ingress_ms;
        let stale = idle_ms > MOTION_INGRESS_STALE_MS;
        if !stale {
            return (self.to_sample(), false);
        }
        // Integrated pose already stopped (zero velocity, no blend): parking midpoint
        // to an older ingress knot pulls resting cursors off-wire (GJ6DFV).
        let motion_idle = self.vx.abs() < 0.5
            && self.vy.abs() < 0.5
            && self.ax.abs() < 0.5
            && self.ay.abs() < 0.5
            && self.correction.is_none();
        if motion_idle {
            return (self.to_sample(), true);
        }
        let mid_x = (self.ingress_x + self.x) * 0.5;
        let mid_y = (self.ingress_y + self.y) * 0.5;
        let sample = MotionSample {
            hide: false,
            anchor: false,
            absolute: true,
            x_q: quantize(mid_x),
            y_q: quantize(mid_y),
            dt_ms: 0,
            vx_q: 0,
            vy_q: 0,
            ax_q: 0,
            ay_q: 0,
            // Midpoint is not either knot. Leave the mover clock unset.
            client_time_ms: 0,
        };
        (sample, true)
    }
}
