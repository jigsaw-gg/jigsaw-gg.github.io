//! Rasterize each piece and sample a fading brush around its outline.

use super::AdaptiveQuery;
use super::brush::sample_piece;
pub use super::model::AdaptiveMap;
use super::raster::{SampleGrid, downsample_blocks};
use crate::jigsaw::build_puzzle;

pub fn from_bytes(
    bytes: &[u8],
    query: &AdaptiveQuery,
    block_size: u32,
) -> Result<AdaptiveMap, String> {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8_000);
    limits.max_image_height = Some(8_000);
    limits.max_alloc = Some(128 * 1024 * 1024);
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|err| format!("image format: {err}"))?;
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|err| format!("image decode: {err}"))?;
    from_image(&image, query, block_size)
}

pub fn from_image(
    image: &image::DynamicImage,
    query: &AdaptiveQuery,
    block_size: u32,
) -> Result<AdaptiveMap, String> {
    let rgba = image.to_rgba8();
    let (img_w, img_h) = rgba.dimensions();
    if img_w == 0 || img_h == 0 {
        return Err("empty image".into());
    }
    let puzzle = build_puzzle(
        query.image_width,
        query.image_height,
        query.piece_count,
        query.seed,
    );
    let block = block_size.max(1);
    let blocks_x = query.image_width.div_ceil(block);
    let blocks_y = query.image_height.div_ceil(block);
    let colors = downsample_blocks(
        &rgba,
        query.image_width,
        query.image_height,
        block,
        blocks_x,
        blocks_y,
    );
    let radius_px = brush_radius(puzzle.cell_w, puzzle.cell_h, block);
    let radius_blocks = ((radius_px / block as f64).ceil() as i32).max(2);
    let halo_blocks = radius_blocks.saturating_mul(HALO_REACH).max(radius_blocks);

    let grid = SampleGrid {
        colors: &colors,
        blocks_x,
        blocks_y,
        block,
        setup_w: query.image_width,
        setup_h: query.image_height,
        radius_blocks,
        halo_blocks,
    };
    let pieces = sample_pieces(&puzzle, &grid);

    Ok(AdaptiveMap {
        block_size: block,
        image_width: query.image_width,
        image_height: query.image_height,
        cols: puzzle.cols,
        rows: puzzle.rows,
        cell_w: puzzle.cell_w,
        cell_h: puzzle.cell_h,
        pieces,
    })
}

fn sample_pieces(
    puzzle: &crate::jigsaw::PuzzleGeom,
    grid: &SampleGrid<'_>,
) -> Vec<super::model::AdaptivePiece> {
    let pieces = &puzzle.pieces;
    let workers = std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(1)
        .clamp(1, pieces.len().max(1));
    if workers == 1 || pieces.len() < 4 {
        return pieces
            .iter()
            .map(|piece| sample_piece(piece.col, piece.row, &piece.points, grid))
            .collect();
    }
    let chunk = pieces.len().div_ceil(workers);
    std::thread::scope(|scope| {
        let mut joins = Vec::new();
        for group in pieces.chunks(chunk) {
            joins.push(scope.spawn(move || {
                group
                    .iter()
                    .map(|piece| sample_piece(piece.col, piece.row, &piece.points, grid))
                    .collect::<Vec<_>>()
            }));
        }
        joins
            .into_iter()
            .flat_map(|join| join.join().expect("adaptive background worker"))
            .collect()
    })
}

/// Painted aura radius, as a multiple of the edge-color brush.
pub(super) const HALO_REACH: i32 = 10;

fn brush_radius(cell_w: f64, cell_h: f64, block: u32) -> f64 {
    (cell_w.min(cell_h) * 0.32).clamp(block as f64 * 3.0, block as f64 * 8.0)
}
