//! Razor edge cuts, matching `apps/web/src/jigsaw/razor.ts`.

mod place;

use super::dip::{LocalPoint, clamp, sample_dip, scale_to_arc, trace_dip};
use place::{flat_edge, hand_line, lat_on, pin_ends, rotate_about_center, seat_tab};

pub struct RazorEdge {
    pub points: Vec<LocalPoint>,
}

const DIP_BORDER: f64 = 0.954;

pub fn razor_cut(rng: &mut impl FnMut() -> f64, length: f64, cross: f64) -> RazorEdge {
    if length <= 0.0 || cross <= 0.0 {
        return flat_edge(length.max(0.0));
    }
    let sign = if rng() < 0.5 { -1.0 } else { 1.0 };
    let reach = length.min(cross);
    let border = reach * DIP_BORDER;
    let mut tab = trace_dip(&sample_dip(rng));
    rotate_about_center(&mut tab, (rng() - 0.5) * 0.08);
    pin_ends(&mut tab);
    scale_to_arc(&mut tab, border);
    let origin = tab.first().map(|p| p.along).unwrap_or(0.0);
    let tip = tab.last().map(|p| p.along).unwrap_or(border);
    for point in &mut tab {
        point.along -= origin;
    }
    let span = tip - origin;
    if span <= 1e-3 {
        return flat_edge(length);
    }

    let mut min_along = f64::INFINITY;
    let mut max_along = f64::NEG_INFINITY;
    for point in &tab {
        min_along = min_along.min(point.along);
        max_along = max_along.max(point.along);
    }
    let box_span = (max_along - min_along).max(1e-6);
    let inset = (reach * 0.18).min((length - box_span) / 2.0).max(0.0);
    let slack = (length - box_span - 2.0 * inset).max(0.0);
    let play = slack * 0.4;
    let start = inset - min_along + (slack - play) / 2.0 + rng() * play;
    let hand = hand_line(rng, length, cross);
    let placed = seat_tab(
        &tab,
        start,
        span,
        lat_on(&hand, clamp(start, 0.0, length)),
        lat_on(&hand, clamp(start + span, 0.0, length)),
        sign,
    );
    let open = placed.first().map(|p| p.along).unwrap_or(start);
    let close = placed.last().map(|p| p.along).unwrap_or(start + span);
    let mut points = Vec::new();
    for point in &hand {
        if point.along < open {
            points.push(*point);
        }
    }
    points.extend(placed);
    for point in &hand {
        if point.along > close {
            points.push(*point);
        }
    }
    RazorEdge { points }
}
