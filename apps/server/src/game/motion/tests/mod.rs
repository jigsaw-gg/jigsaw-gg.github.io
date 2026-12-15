mod broadcast;
mod ingress;

use super::*;

pub(super) fn sample(
    absolute: bool,
    anchor: bool,
    hide: bool,
    x_px: f32,
    y_px: f32,
) -> MotionSample {
    sample_at(absolute, anchor, hide, x_px, y_px, 0)
}

pub(super) fn sample_at(
    absolute: bool,
    anchor: bool,
    hide: bool,
    x_px: f32,
    y_px: f32,
    client_time_ms: u32,
) -> MotionSample {
    MotionSample {
        hide,
        anchor,
        absolute,
        x_q: quantize(x_px),
        y_q: quantize(y_px),
        dt_ms: 16,
        vx_q: 0,
        vy_q: 0,
        ax_q: 0,
        ay_q: 0,
        client_time_ms,
    }
}
