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
    let cols_rounded = (ideal_cols.round() as i32).max(1);
    let rows_rounded = (ideal_rows.round() as i32).max(1);

    // Best square pieces for this column count, and for this row count.
    let from_cols = (cols_rounded, squarest_rows(cols_rounded, iw, ih));
    let from_rows = (squarest_cols(rows_rounded, iw, ih), rows_rounded);
    let cols_key = grid_key(
        from_cols.0,
        from_cols.1,
        iw,
        ih,
        count,
        ideal_cols,
        ideal_rows,
    );
    let rows_key = grid_key(
        from_rows.0,
        from_rows.1,
        iw,
        ih,
        count,
        ideal_cols,
        ideal_rows,
    );
    let (best_cols, best_rows) = if better_grid(&rows_key, &cols_key) {
        from_rows
    } else {
        from_cols
    };
    (best_cols as u32, best_rows as u32)
}

fn squarest_rows(cols: i32, image_width: f64, image_height: f64) -> i32 {
    squarer_axis(cols as f64 * image_height / image_width, |rows| {
        piece_stretch(cols, rows, image_width, image_height)
    })
}

fn squarest_cols(rows: i32, image_width: f64, image_height: f64) -> i32 {
    squarer_axis(rows as f64 * image_width / image_height, |cols| {
        piece_stretch(cols, rows, image_width, image_height)
    })
}

/// The integer nearest `ideal` whose pieces are closer to square.
fn squarer_axis(ideal: f64, stretch_at: impl Fn(i32) -> f64) -> i32 {
    if !ideal.is_finite() || ideal <= 1.0 {
        return 1;
    }
    let lo = (ideal.floor() as i32).max(1);
    let hi = ideal.ceil() as i32;
    if hi == lo {
        return lo;
    }
    let stretch_lo = stretch_at(lo);
    let stretch_hi = stretch_at(hi);
    if stretch_lo < stretch_hi - 1e-9 {
        return lo;
    }
    if stretch_hi < stretch_lo - 1e-9 {
        return hi;
    }
    if (lo as f64 - ideal).abs() <= (hi as f64 - ideal).abs() {
        lo
    } else {
        hi
    }
}

fn piece_stretch(cols: i32, rows: i32, image_width: f64, image_height: f64) -> f64 {
    let ratio = (image_width / cols as f64) / (image_height / rows as f64);
    if ratio >= 1.0 {
        ratio
    } else {
        1.0 / ratio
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
    let stretch = piece_stretch(cols, rows, image_width, image_height);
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

#[cfg(test)]
mod tests {
    use super::choose_grid;

    #[test]
    fn landscape_exact_grid_stays() {
        assert_eq!(choose_grid(6, 600, 400), (3, 2));
    }

    #[test]
    fn each_column_count_keeps_its_squarest_rows() {
        // 1050×1247. Column 13 stays 13×15, which is squarer than 13×16.
        // Row 15's squarest partner is also 13, so that layout stays.
        assert_eq!(choose_grid(168, 1050, 1247), (12, 14));
        assert_eq!(choose_grid(195, 1050, 1247), (13, 15));
        assert_eq!(choose_grid(208, 1050, 1247), (13, 15));
        assert_eq!(choose_grid(238, 1050, 1247), (14, 17));
        assert_eq!(choose_grid(270, 1050, 1247), (15, 18));
    }
}
