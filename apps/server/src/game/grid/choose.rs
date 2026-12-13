use crate::game::constants::MAX_PIECE_COUNT;
use crate::proto::game::v1::PuzzleSetup;

pub fn choose_grid(piece_count: u32, image_width: u32, image_height: u32) -> (u32, u32) {
    let count = piece_count as i32;
    if count < 1 || image_width == 0 || image_height == 0 {
        return (1, 1);
    }

    let iw = image_width as f64;
    let ih = image_height as f64;
    let side = ((iw * ih) / count as f64).sqrt();
    let ideal_cols = iw / side;
    let ideal_rows = ih / side;
    let col_band = axis_band(ideal_cols);
    let row_band = axis_band(ideal_rows);

    let mut best_cols = col_band.rounded;
    let mut best_rows = row_band.rounded;
    let mut best_key = grid_key(best_cols, best_rows, iw, ih, count, ideal_cols, ideal_rows);

    for rows in row_band.lo..=row_band.hi {
        for cols in col_band.lo..=col_band.hi {
            let key = grid_key(cols, rows, iw, ih, count, ideal_cols, ideal_rows);
            if better_grid(&key, &best_key) {
                best_cols = cols;
                best_rows = rows;
                best_key = key;
            }
        }
    }

    (best_cols as u32, best_rows as u32)
}

struct AxisBand {
    lo: i32,
    hi: i32,
    rounded: i32,
}

fn axis_band(ideal: f64) -> AxisBand {
    if !ideal.is_finite() || ideal < 1.0 {
        return AxisBand {
            lo: 1,
            hi: 1,
            rounded: 1,
        };
    }
    AxisBand {
        lo: (ideal.floor() as i32 - 1).max(1),
        hi: ideal.ceil() as i32 + 1,
        rounded: (ideal.round() as i32).max(1),
    }
}

fn grid_key(
    cols: i32,
    rows: i32,
    image_width: f64,
    image_height: f64,
    count: i32,
    ideal_cols: f64,
    ideal_rows: f64,
) -> [f64; 6] {
    let piece_width = image_width / cols as f64;
    let piece_height = image_height / rows as f64;
    let ratio = piece_width / piece_height;
    let stretch = if ratio >= 1.0 { ratio } else { 1.0 / ratio };
    let count_gap = ((cols * rows) - count).abs() as f64;
    let drift = (cols as f64 - ideal_cols).abs() + (rows as f64 - ideal_rows).abs();
    let across = image_width >= image_height;
    let turned = if across { cols < rows } else { rows < cols };
    [
        stretch,
        count_gap,
        drift,
        if turned { 1.0 } else { 0.0 },
        rows as f64,
        cols as f64,
    ]
}

fn better_grid(next: &[f64; 6], best: &[f64; 6]) -> bool {
    for i in 0..6 {
        let candidate = next[i];
        let current = best[i];
        if candidate < current - 1e-9 {
            return true;
        }
        if current < candidate - 1e-9 {
            return false;
        }
    }
    false
}

pub fn validate_setup(setup: &PuzzleSetup) -> Result<(), String> {
    if setup.image_url.is_empty() {
        return Err("image_url required".into());
    }
    if setup.image_width == 0 || setup.image_height == 0 {
        return Err("image dimensions must be positive".into());
    }
    if setup.piece_count == 0 || setup.piece_count > MAX_PIECE_COUNT {
        return Err(format!(
            "piece_count must be 1..={MAX_PIECE_COUNT}, got {}",
            setup.piece_count
        ));
    }
    Ok(())
}

pub fn setups_equivalent(a: &PuzzleSetup, b: &PuzzleSetup) -> bool {
    a.image_url == b.image_url
        && a.image_width == b.image_width
        && a.image_height == b.image_height
        && a.piece_count == b.piece_count
        && a.seed == b.seed
        && a.rotation_enabled == b.rotation_enabled
}
