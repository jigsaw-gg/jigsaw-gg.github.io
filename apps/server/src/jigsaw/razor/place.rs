//! Hand-drawn edge, tab seating, and outline cleanup for a razor cut.

use super::super::dip::LocalPoint;
use super::RazorEdge;

pub(super) fn hand_line(rng: &mut impl FnMut() -> f64, length: f64, cross: f64) -> Vec<LocalPoint> {
    let steps = 96;
    let waves: Vec<(f64, f64, f64)> = (0..4)
        .map(|index| {
            (
                (index as f64 + 1.0) * (0.7 + rng() * 0.8),
                rng() * std::f64::consts::PI * 2.0,
                (0.18 + rng() * 0.2) / (index as f64 + 1.0),
            )
        })
        .collect();
    let mut points = vec![LocalPoint {
        along: 0.0,
        lat: 0.0,
    }];
    let mut along = 0.0;
    let mut lat = 0.0;
    let mut theta = 0.0;
    let ds = length / steps as f64;
    for index in 1..=steps {
        let u = index as f64 / steps as f64;
        let mut aim = 0.0;
        for (freq, phase, mag) in &waves {
            aim += (freq * std::f64::consts::PI * u + phase).sin() * mag;
        }
        theta += (aim - (lat / length) * 1.5 - theta) * 0.42;
        theta = theta.clamp(-0.55, 0.55);
        along += theta.cos() * ds;
        lat += theta.sin() * ds;
        points.push(LocalPoint { along, lat });
    }
    let count = points.len() - 1;
    let end_along = {
        let value = points[count].along;
        if value == 0.0 { length } else { value }
    };
    let end_lat = points[count].lat;
    for (index, point) in points.iter_mut().enumerate().take(count + 1) {
        let u = index as f64 / count as f64;
        point.along = (point.along / end_along) * length;
        point.lat -= end_lat * u;
    }
    points[0] = LocalPoint {
        along: 0.0,
        lat: 0.0,
    };
    points[count] = LocalPoint {
        along: length,
        lat: 0.0,
    };
    let cap = length.min(cross) * 0.04;
    let mut peak = 0.0;
    for point in &points {
        peak = f64::max(peak, point.lat.abs());
    }
    if peak > cap {
        let scale = cap / peak;
        for point in &mut points {
            point.lat *= scale;
        }
    }
    points
}

pub(super) fn seat_tab(
    tab: &[LocalPoint],
    start: f64,
    span: f64,
    b0: f64,
    b1: f64,
    sign: f64,
) -> Vec<LocalPoint> {
    let chord = span.hypot(b1 - b0);
    let chord = if chord == 0.0 { 1.0 } else { chord };
    let fx = span / chord;
    let fy = (b1 - b0) / chord;
    let nx = -fy;
    let ny = fx;
    tab.iter()
        .map(|point| {
            let dist = if span == 0.0 {
                0.0
            } else {
                (point.along / span) * chord
            };
            let side = point.lat * sign;
            LocalPoint {
                along: start + fx * dist + nx * side,
                lat: b0 + fy * dist + ny * side,
            }
        })
        .collect()
}

pub(super) fn lat_on(path: &[LocalPoint], along: f64) -> f64 {
    if path.is_empty() || along <= 0.0 {
        return 0.0;
    }
    let last = path[path.len() - 1];
    if along >= last.along {
        return 0.0;
    }
    let mut lo = 0;
    let mut hi = path.len() - 1;
    while hi - lo > 1 {
        let mid = (lo + hi) >> 1;
        if path[mid].along < along {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let left = path[lo];
    let right = path[hi];
    let span = right.along - left.along;
    let fraction = if span == 0.0 {
        0.0
    } else {
        (along - left.along) / span
    };
    left.lat + (right.lat - left.lat) * fraction
}

pub(super) fn pin_ends(points: &mut [LocalPoint]) {
    let count = points.len().saturating_sub(1);
    if count < 1 {
        return;
    }
    let start_along = points[0].along;
    let start_lat = points[0].lat;
    let end_lat = points[count].lat;
    for (index, point) in points.iter_mut().enumerate().take(count + 1) {
        let u = index as f64 / count as f64;
        point.along -= start_along;
        point.lat -= start_lat * (1.0 - u) + end_lat * u;
    }
}

pub(super) fn rotate_about_center(points: &mut [LocalPoint], angle: f64) {
    let count = points.len().saturating_sub(1);
    if count < 1 || angle == 0.0 {
        return;
    }
    let origin = points[count].along / 2.0;
    let cos = angle.cos();
    let sin = angle.sin();
    for point in points.iter_mut() {
        let x = point.along - origin;
        let y = point.lat;
        point.along = origin + x * cos - y * sin;
        point.lat = x * sin + y * cos;
    }
}

pub(super) fn flat_edge(length: f64) -> RazorEdge {
    RazorEdge {
        points: vec![
            LocalPoint {
                along: 0.0,
                lat: 0.0,
            },
            LocalPoint {
                along: length,
                lat: 0.0,
            },
        ],
    }
}
