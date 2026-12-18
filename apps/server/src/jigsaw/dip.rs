//! Dip outline, matching `apps/web/src/jigsaw/dip.ts`.

#[derive(Clone, Copy, Debug)]
pub struct LocalPoint {
    pub along: f64,
    pub lat: f64,
}

const DIP_STEPS: usize = 210;

pub struct DipShape {
    alpha_in: f64,
    alpha_out: f64,
    entry_frac: f64,
    exit_frac: f64,
    entry_power: f64,
    exit_power: f64,
    bowl_shape: f64,
    bowl_bias: f64,
    sharp: f64,
    floor: f64,
    ripple: f64,
    ripple_freq: f64,
    ripple_phase: f64,
}

pub fn sample_dip(rng: &mut impl FnMut() -> f64) -> DipShape {
    let roll = rng();
    let stretch: f64;
    let neck: f64;
    let bias: f64;
    let skew: f64;
    if roll < 0.3 {
        stretch = rng() * 0.08;
        neck = rng();
        bias = (rng() - 0.5) * 0.2;
        skew = (rng() - 0.5) * 0.3;
    } else if roll < 0.55 {
        stretch = 0.84 + rng() * 0.16;
        neck = 0.0;
        bias = (rng() - 0.5) * 0.22;
        skew = (rng() - 0.5) * 0.28;
    } else if roll < 0.76 {
        stretch = 0.36 + rng() * 0.24;
        neck = rng() * 0.2;
        bias = (rng() - 0.5) * 0.4;
        skew = (rng() - 0.5) * 0.5;
    } else {
        stretch = 0.58 + rng() * 0.22;
        neck = 0.0;
        bias = if rng() < 0.5 { -1.0 } else { 1.0 } * (0.5 + rng() * 0.35);
        skew = if rng() < 0.5 { -1.0 } else { 1.0 } * (0.3 + rng() * 0.35);
    }
    let ease = stretch * stretch * (3.0 - 2.0 * stretch);
    let alpha = lerp(2.42, 1.48, ease);
    let skew_scale = 1.0 + skew * 0.14;
    let round_bowl = -0.72 * neck;
    DipShape {
        alpha_in: alpha * skew_scale,
        alpha_out: alpha / skew_scale,
        entry_frac: clamp(lerp(0.105, 0.055, ease) * (1.0 - skew * 0.08), 0.048, 0.16),
        exit_frac: clamp(lerp(0.105, 0.055, ease) * (1.0 + skew * 0.08), 0.048, 0.16),
        entry_power: lerp(1.2, 1.55, ease),
        exit_power: lerp(1.2, 1.55, ease),
        bowl_shape: lerp(round_bowl, 0.992, ease),
        bowl_bias: bias,
        sharp: lerp(0.18, 0.058, ease),
        floor: lerp(if neck > 0.3 { 0.06 } else { 0.32 }, 0.001, ease),
        ripple: rng() * 0.35,
        ripple_freq: if rng() < 0.65 { 1.0 } else { 2.0 },
        ripple_phase: rng() * std::f64::consts::PI * 2.0,
    }
}

pub fn trace_dip(shape: &DipShape) -> Vec<LocalPoint> {
    let s_in = shape.entry_frac;
    let s_out = shape.exit_frac;
    let s_bowl = 1.0 - s_in - s_out;
    let entry_norm = shape.entry_power + 1.0;
    let exit_norm = shape.exit_power + 1.0;
    let bowl_samples = 180usize;
    let mut bowl = Vec::with_capacity(bowl_samples);
    let mut bowl_integral = 0.0;
    for index in 0..bowl_samples {
        let t = (index as f64 + 0.5) / bowl_samples as f64;
        let mut density = bowl_density(t, shape);
        density *= 1.0
            + shape.ripple
                * (std::f64::consts::PI * 2.0 * shape.ripple_freq * t + shape.ripple_phase).sin();
        density = density.max(shape.floor * 0.35);
        bowl.push(density);
        bowl_integral += density;
    }
    bowl_integral /= bowl_samples as f64;
    let bowl_angle = -(shape.alpha_in + shape.alpha_out);
    let mut points = Vec::with_capacity(DIP_STEPS + 1);
    let mut along = 0.0;
    let mut lat = 0.0;
    let mut theta = 0.0;
    let ds = 1.0 / DIP_STEPS as f64;
    for index in 0..=DIP_STEPS {
        points.push(LocalPoint { along, lat });
        if index == DIP_STEPS {
            break;
        }
        let s = (index as f64 + 0.5) * ds;
        let kappa = if s < s_in {
            ((shape.alpha_in * entry_norm) / s_in) * (s / s_in).powf(shape.entry_power)
        } else if s < s_in + s_bowl {
            let t = (s - s_in) / s_bowl;
            let idx = ((t * bowl_samples as f64).floor() as usize).min(bowl_samples - 1);
            (bowl_angle / s_bowl) * (bowl[idx] / bowl_integral)
        } else {
            let t = (s - s_in - s_bowl) / s_out;
            ((shape.alpha_out * exit_norm) / s_out) * (1.0 - t).powf(shape.exit_power)
        };
        theta += kappa * ds;
        along += theta.cos() * ds;
        lat += theta.sin() * ds;
    }
    scale_to_arc(&mut points, 1.0);
    points
}

fn bowl_density(t: f64, shape: &DipShape) -> f64 {
    let center = clamp(0.5 + shape.bowl_bias * 0.28, 0.18, 0.82);
    let peak = (-((t - center).powi(2)) / (2.0 * shape.sharp * shape.sharp)).exp();
    let end_spread = 2.0 * 0.09 * 0.09;
    let ends = 0.55 * ((-(t * t) / end_spread).exp() + (-((t - 1.0).powi(2)) / end_spread).exp());
    let raw = if shape.bowl_shape >= 0.0 {
        1.0 - shape.bowl_shape + shape.bowl_shape * peak
    } else {
        1.0 + shape.bowl_shape + -shape.bowl_shape * ends
    };
    raw.max(shape.floor)
}

pub fn scale_to_arc(points: &mut [LocalPoint], arc: f64) {
    let mut length = 0.0;
    for index in 1..points.len() {
        let prev = points[index - 1];
        let point = points[index];
        length += (point.along - prev.along).hypot(point.lat - prev.lat);
    }
    if length <= 1e-8 {
        return;
    }
    let scale = arc / length;
    for point in points.iter_mut() {
        point.along *= scale;
        point.lat *= scale;
    }
}

pub fn lerp(from: f64, to: f64, t: f64) -> f64 {
    from + (to - from) * t
}

pub fn clamp(value: f64, lo: f64, hi: f64) -> f64 {
    value.max(lo).min(hi)
}
