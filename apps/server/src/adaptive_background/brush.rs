//! Circular fading brush and weighted-median halo for one piece.
//!
//! Edge color is read with the short brush. Alpha is then stretched out to
//! [`super::sample::HALO_REACH`] times that radius.

use std::collections::HashMap;

use base64::Engine;

use super::distance::nearest_feature;
use super::model::AdaptivePiece;
use super::raster::{BlockColor, SampleGrid, linear_to_u8, raster_coverage};
use crate::jigsaw::Point;

pub(super) fn sample_piece(
    col: u32,
    row: u32,
    points: &[Point],
    grid: &SampleGrid<'_>,
) -> AdaptivePiece {
    let block = grid.block;
    let color_radius = grid.radius_blocks.max(1);
    let halo_radius = grid.halo_blocks.max(color_radius);
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for point in points {
        min_x = min_x.min(point.x);
        min_y = min_y.min(point.y);
        max_x = max_x.max(point.x);
        max_y = max_y.max(point.y);
    }
    let halo = halo_radius * block as i32;
    let origin_x = ((min_x.floor() as i32) - halo).div_euclid(block as i32);
    let origin_y = ((min_y.floor() as i32) - halo).div_euclid(block as i32);
    let end_x = ((max_x.ceil() as i32) + halo + block as i32 - 1).div_euclid(block as i32);
    let end_y = ((max_y.ceil() as i32) + halo + block as i32 - 1).div_euclid(block as i32);
    let width = (end_x - origin_x + 1).max(1) as u32;
    let height = (end_y - origin_y + 1).max(1) as u32;

    let cover = raster_coverage(points, origin_x, origin_y, width, height, grid);
    let feature: Vec<bool> = cover.iter().map(|coverage| *coverage > 0.02).collect();
    let nearest = nearest_feature(&feature, width as usize, height as usize);

    let mut rgba = vec![0u8; (width * height * 4) as usize];
    let mut colors: HashMap<(i32, i32), Option<[u8; 3]>> = HashMap::new();
    let reach = halo_radius as f64;
    for ly in 0..height {
        for lx in 0..width {
            let index = (ly * width + lx) as usize;
            let coverage = cover[index];
            if coverage > 0.92 {
                continue;
            }
            let Some((sx, sy)) = nearest[index] else {
                continue;
            };
            let dx = (lx as i32 - sx) as f64;
            let dy = (ly as i32 - sy) as f64;
            let dist = (dx * dx + dy * dy).sqrt();
            if dist > reach {
                continue;
            }
            let color = colors.entry((sx, sy)).or_insert_with(|| {
                edge_color(
                    (sx, sy),
                    &Stamp {
                        origin_x,
                        origin_y,
                        width,
                        height,
                        cover: &cover,
                        color_radius,
                    },
                    grid,
                )
            });
            let Some([red, green, blue]) = color else {
                continue;
            };
            let t = dist / reach;
            let fade = (1.0 - t) * (1.0 - t) * (1.0 - coverage);
            let alpha = (fade * 255.0).round().clamp(0.0, 255.0) as u8;
            if alpha == 0 {
                continue;
            }
            let i = index * 4;
            rgba[i] = *red;
            rgba[i + 1] = *green;
            rgba[i + 2] = *blue;
            rgba[i + 3] = alpha;
        }
    }

    AdaptivePiece {
        col,
        row,
        origin_x,
        origin_y,
        width,
        height,
        rgba_base64: base64::engine::general_purpose::STANDARD.encode(rgba),
    }
}

struct Stamp<'a> {
    origin_x: i32,
    origin_y: i32,
    width: u32,
    height: u32,
    cover: &'a [f64],
    color_radius: i32,
}

fn edge_color(at: (i32, i32), stamp: &Stamp<'_>, grid: &SampleGrid<'_>) -> Option<[u8; 3]> {
    let (sx, sy) = at;
    let radius_blocks = stamp.color_radius;
    let radius = radius_blocks as f64;
    let mut samples: Vec<(f64, f64, f64, f64, f64)> = Vec::new();
    let mut weight_sum = 0.0;
    for oy in -radius_blocks..=radius_blocks {
        for ox in -radius_blocks..=radius_blocks {
            let dist = ((ox * ox + oy * oy) as f64).sqrt();
            if dist > radius {
                continue;
            }
            let px = sx + ox;
            let py = sy + oy;
            if px < 0 || py < 0 || px >= stamp.width as i32 || py >= stamp.height as i32 {
                continue;
            }
            let src_cover = stamp.cover[(py as u32 * stamp.width + px as u32) as usize];
            if src_cover <= 0.02 {
                continue;
            }
            let falloff = {
                let t = dist / radius;
                (1.0 - t) * (1.0 - t)
            };
            let weight = falloff * src_cover;
            if weight <= 1e-6 {
                continue;
            }
            let bx = stamp.origin_x + px;
            let by = stamp.origin_y + py;
            if bx < 0 || by < 0 || bx >= grid.blocks_x as i32 || by >= grid.blocks_y as i32 {
                continue;
            }
            let color: BlockColor = grid.colors[(by as u32 * grid.blocks_x + bx as u32) as usize];
            if !color.opaque {
                continue;
            }
            let luma = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
            samples.push((weight, luma, color.r, color.g, color.b));
            weight_sum += weight;
        }
    }
    if samples.is_empty() || weight_sum <= 1e-6 {
        return None;
    }
    samples.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
    let mut walked = 0.0;
    let mut picked = samples[samples.len() / 2];
    for sample in &samples {
        walked += sample.0;
        if walked >= weight_sum * 0.5 {
            picked = *sample;
            break;
        }
    }
    Some([
        linear_to_u8(picked.2),
        linear_to_u8(picked.3),
        linear_to_u8(picked.4),
    ])
}
