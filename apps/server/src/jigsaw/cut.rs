//! Piece polygons, matching `apps/web/src/jigsaw/cut.impl.ts`.

use std::collections::HashMap;

use super::dip::LocalPoint;
use super::random::{mix_seed, mulberry32};
use super::razor::razor_cut;
use crate::game::choose_grid;

#[derive(Clone, Copy, Debug)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug)]
pub struct PieceGeom {
    pub col: u32,
    pub row: u32,
    pub points: Vec<Point>,
}

#[derive(Clone, Debug)]
pub struct PuzzleGeom {
    pub cols: u32,
    pub rows: u32,
    pub cell_w: f64,
    pub cell_h: f64,
    pub pieces: Vec<PieceGeom>,
}

pub fn build_puzzle(
    image_width: u32,
    image_height: u32,
    piece_count: u32,
    seed: u32,
) -> PuzzleGeom {
    let (cols, rows) = choose_grid(piece_count, image_width, image_height);
    let cell_w = image_width as f64 / cols as f64;
    let cell_h = image_height as f64 / rows as f64;
    let mut horizontal = HashMap::new();
    let mut vertical = HashMap::new();

    for boundary in 1..rows {
        for col in 0..cols {
            let mut rng = rng_for(seed, 1, col, boundary);
            let cut = razor_cut(&mut rng, cell_w, cell_h);
            let y = boundary as f64 * cell_h;
            let x = col as f64 * cell_w;
            horizontal.insert(
                edge_key(col, boundary),
                place_cut(x, y, x + cell_w, y, &cut.points),
            );
        }
    }

    for boundary in 1..cols {
        for row in 0..rows {
            let mut rng = rng_for(seed, 2, boundary, row);
            let cut = razor_cut(&mut rng, cell_h, cell_w);
            let x = boundary as f64 * cell_w;
            let y = row as f64 * cell_h;
            vertical.insert(
                edge_key(boundary, row),
                place_cut(x, y, x, y + cell_h, &cut.points),
            );
        }
    }

    let mut pieces = Vec::with_capacity((cols * rows) as usize);
    for row in 0..rows {
        for col in 0..cols {
            let x = col as f64 * cell_w;
            let y = row as f64 * cell_h;
            let mut points = Vec::new();
            let top = if row == 0 {
                straight(x, y, x + cell_w, y)
            } else {
                horizontal
                    .get(&edge_key(col, row))
                    .cloned()
                    .unwrap_or_else(|| straight(x, y, x + cell_w, y))
            };
            append(&mut points, &top, false);
            let right = if col == cols - 1 {
                straight(x + cell_w, y, x + cell_w, y + cell_h)
            } else {
                vertical
                    .get(&edge_key(col + 1, row))
                    .cloned()
                    .unwrap_or_else(|| straight(x + cell_w, y, x + cell_w, y + cell_h))
            };
            append(&mut points, &right, false);
            let bottom_outer = row == rows - 1;
            let bottom = if bottom_outer {
                straight(x + cell_w, y + cell_h, x, y + cell_h)
            } else {
                horizontal
                    .get(&edge_key(col, row + 1))
                    .cloned()
                    .unwrap_or_else(|| straight(x, y + cell_h, x + cell_w, y + cell_h))
            };
            append(&mut points, &bottom, !bottom_outer);
            let left_outer = col == 0;
            let left = if left_outer {
                straight(x, y + cell_h, x, y)
            } else {
                vertical
                    .get(&edge_key(col, row))
                    .cloned()
                    .unwrap_or_else(|| straight(x, y, x, y + cell_h))
            };
            append(&mut points, &left, !left_outer);
            pieces.push(PieceGeom { col, row, points });
        }
    }

    PuzzleGeom {
        cols,
        rows,
        cell_w,
        cell_h,
        pieces,
    }
}

fn place_cut(x0: f64, y0: f64, x1: f64, y1: f64, points: &[LocalPoint]) -> Vec<Point> {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len = dx.hypot(dy);
    let len = if len == 0.0 { 1.0 } else { len };
    let fx = dx / len;
    let fy = dy / len;
    let nx = -fy;
    let ny = fx;
    points
        .iter()
        .map(|point| Point {
            x: x0 + fx * point.along + nx * point.lat,
            y: y0 + fy * point.along + ny * point.lat,
        })
        .collect()
}

fn straight(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<Point> {
    vec![Point { x: x0, y: y0 }, Point { x: x1, y: y1 }]
}

fn append(points: &mut Vec<Point>, edge: &[Point], reverse: bool) {
    let sequence: Vec<Point> = if reverse {
        edge.iter().copied().rev().collect()
    } else {
        edge.to_vec()
    };
    let start = if points.is_empty() { 0 } else { 1 };
    for point in sequence.iter().skip(start) {
        points.push(*point);
    }
}

fn edge_key(a: u32, b: u32) -> String {
    format!("{a}:{b}")
}

fn rng_for(seed: u32, kind: u32, a: u32, b: u32) -> impl FnMut() -> f64 {
    let salt = kind * 1_000_003 + a * 1_009 + b;
    mulberry32(mix_seed(seed, salt))
}
