//! Block downsample, piece coverage, and sRGB helpers.

use crate::jigsaw::Point;

#[derive(Clone, Copy)]
pub(super) struct BlockColor {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub opaque: bool,
}

pub(super) struct SampleGrid<'a> {
    pub colors: &'a [BlockColor],
    pub blocks_x: u32,
    pub blocks_y: u32,
    pub block: u32,
    pub setup_w: u32,
    pub setup_h: u32,
    /// Brush used to read the edge color, in blocks.
    pub radius_blocks: i32,
    /// How far the painted aura reaches, in blocks.
    pub halo_blocks: i32,
}

pub(super) fn downsample_blocks(
    rgba: &image::RgbaImage,
    setup_w: u32,
    setup_h: u32,
    block: u32,
    blocks_x: u32,
    blocks_y: u32,
) -> Vec<BlockColor> {
    let (img_w, img_h) = rgba.dimensions();
    let mut out = vec![
        BlockColor {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            opaque: false
        };
        (blocks_x * blocks_y) as usize
    ];
    for by in 0..blocks_y {
        for bx in 0..blocks_x {
            let x0 = bx * block;
            let y0 = by * block;
            let x1 = (x0 + block).min(setup_w);
            let y1 = (y0 + block).min(setup_h);
            let mut r = 0.0;
            let mut g = 0.0;
            let mut b = 0.0;
            let mut n = 0u32;
            for y in y0..y1 {
                for x in x0..x1 {
                    let ix = ((x as f64 + 0.5) * img_w as f64 / setup_w as f64)
                        .floor()
                        .clamp(0.0, (img_w - 1) as f64) as u32;
                    let iy = ((y as f64 + 0.5) * img_h as f64 / setup_h as f64)
                        .floor()
                        .clamp(0.0, (img_h - 1) as f64) as u32;
                    let pixel = rgba.get_pixel(ix, iy);
                    if pixel[3] < 16 {
                        continue;
                    }
                    r += srgb_to_linear(pixel[0]);
                    g += srgb_to_linear(pixel[1]);
                    b += srgb_to_linear(pixel[2]);
                    n += 1;
                }
            }
            if n > 0 {
                let inv = 1.0 / n as f64;
                out[(by * blocks_x + bx) as usize] = BlockColor {
                    r: r * inv,
                    g: g * inv,
                    b: b * inv,
                    opaque: true,
                };
            }
        }
    }
    out
}

pub(super) fn raster_coverage(
    points: &[Point],
    origin_x: i32,
    origin_y: i32,
    width: u32,
    height: u32,
    grid: &SampleGrid<'_>,
) -> Vec<f64> {
    let block = grid.block;
    let setup_w = grid.setup_w;
    let setup_h = grid.setup_h;
    let (piece_min_x, piece_min_y, piece_max_x, piece_max_y) = piece_bounds(points);
    let mut hits = vec![0u8; (width * height) as usize];
    const STEPS: i32 = 4;
    let inv_steps = 1.0 / STEPS as f64;
    let mut xs = Vec::new();
    if points.len() >= 3 {
        for ly in 0..height {
            let block_y0 = origin_y as f64 * block as f64 + ly as f64 * block as f64;
            if block_y0 > piece_max_y || block_y0 + (block as f64) < piece_min_y {
                continue;
            }
            for sy in 0..STEPS {
                let y = origin_y as f64 * block as f64
                    + (ly as f64 + (sy as f64 + 0.5) * inv_steps) * block as f64;
                if y < 0.0 || y >= setup_h as f64 {
                    continue;
                }
                scan_intersections(points, y, &mut xs);
                if xs.len() < 2 {
                    continue;
                }
                let mut span = 0usize;
                for lx in 0..width {
                    let block_x0 = origin_x as f64 * block as f64 + lx as f64 * block as f64;
                    if block_x0 > piece_max_x || block_x0 + (block as f64) < piece_min_x {
                        continue;
                    }
                    for sx in 0..STEPS {
                        let x = origin_x as f64 * block as f64
                            + (lx as f64 + (sx as f64 + 0.5) * inv_steps) * block as f64;
                        if x < 0.0 || x >= setup_w as f64 {
                            continue;
                        }
                        while span + 1 < xs.len() && x >= xs[span + 1] {
                            span += 2;
                        }
                        if span + 1 < xs.len() && x >= xs[span] && x < xs[span + 1] {
                            hits[(ly * width + lx) as usize] += 1;
                        }
                    }
                }
            }
        }
    }
    let total = (STEPS * STEPS) as f64;
    hits.into_iter()
        .map(|count| f64::from(count) / total)
        .collect()
}

fn scan_intersections(points: &[Point], y: f64, xs: &mut Vec<f64>) {
    xs.clear();
    let mut j = points.len() - 1;
    for i in 0..points.len() {
        let pi = points[i];
        let pj = points[j];
        if (pi.y > y) != (pj.y > y) {
            xs.push((pj.x - pi.x) * (y - pi.y) / (pj.y - pi.y) + pi.x);
        }
        j = i;
    }
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
}

fn piece_bounds(points: &[Point]) -> (f64, f64, f64, f64) {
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
    (min_x, min_y, max_x, max_y)
}

pub(super) fn srgb_to_linear(channel: u8) -> f64 {
    let c = channel as f64 / 255.0;
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

pub(super) fn linear_to_u8(channel: f64) -> u8 {
    let c = channel.clamp(0.0, 1.0);
    let srgb = if c <= 0.0031308 {
        12.92 * c
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    (srgb * 255.0).round().clamp(0.0, 255.0) as u8
}
