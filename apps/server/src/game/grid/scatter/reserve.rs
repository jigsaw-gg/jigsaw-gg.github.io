use super::rng::{client_mix_seed, client_unit};
use crate::game::constants::{RAY_ANGLE_EPS, RAY_TURN_DEG, RESERVE_SALT, SLOT_GAP};

/// Empty center for the initial scatter (client `reserveAroundImage`).
/// A1 keeps the image area, with a seeded corner-ray turn of ±5°.
/// The returned box is A1 scaled up, still at A1's ratio, until the
/// assembled image fits and one piece still fits between that image and
/// the nearest starting piece.
pub(super) fn reserve_around_image(
    image_w: f32,
    image_h: f32,
    cell_w: f32,
    cell_h: f32,
    seed: u32,
) -> (f32, f32) {
    let width = f64::from(image_w).max(1.0);
    let height = f64::from(image_h).max(1.0);
    let area = width * height;
    let unit = client_unit(client_mix_seed(seed, RESERVE_SALT));
    let turn = (unit * 2.0 - 1.0) * f64::from(RAY_TURN_DEG).to_radians();
    let half_w = width / 2.0;
    let half_h = height / 2.0;
    let dx = half_w * turn.cos() - half_h * turn.sin();
    let dy = half_w * turn.sin() + half_h * turn.cos();
    let phi = dy.abs().atan2(dx.abs()).clamp(
        f64::from(RAY_ANGLE_EPS),
        std::f64::consts::FRAC_PI_2 - f64::from(RAY_ANGLE_EPS),
    );
    let ratio = phi.tan();
    let a1_w = (area / ratio).sqrt();
    let a1_h = a1_w * ratio;
    let gap_x = f64::from(cell_w) * f64::from(SLOT_GAP);
    let gap_y = f64::from(cell_h) * f64::from(SLOT_GAP);
    let need_w = width + 2.0 * (f64::from(cell_w) - gap_x).max(0.0);
    let need_h = height + 2.0 * (f64::from(cell_h) - gap_y).max(0.0);
    let scale = (need_w / a1_w).max(need_h / a1_h);
    ((a1_w * scale) as f32, (a1_h * scale) as f32)
}

#[cfg(test)]
mod reserve_tests {
    use super::reserve_around_image;

    #[test]
    fn scaled_reserve_fits_image_and_keeps_a1_area() {
        for seed in [1_u32, 42, 99, 12_345] {
            for (width, height) in [
                (600.0, 500.0),
                (1600.0, 900.0),
                (800.0, 800.0),
                (500.0, 900.0),
            ] {
                let cell_w = width / 5.0;
                let cell_h = height / 4.0;
                let (reserve_w, reserve_h) =
                    reserve_around_image(width, height, cell_w, cell_h, seed);
                assert!(reserve_w + 1e-3 >= width);
                assert!(reserve_h + 1e-3 >= height);
                let a1_w = (width * height * reserve_w / reserve_h).sqrt();
                let a1_h = a1_w * reserve_h / reserve_w;
                assert!((a1_w * a1_h - width * height).abs() < 1.0);
                let gap_x = cell_w * crate::game::constants::SLOT_GAP;
                let gap_y = cell_h * crate::game::constants::SLOT_GAP;
                let clear_x = (reserve_w - width) / 2.0 + gap_x;
                let clear_y = (reserve_h - height) / 2.0 + gap_y;
                assert!(clear_x + 1e-2 >= cell_w, "clear x {clear_x} cell {cell_w}");
                assert!(clear_y + 1e-2 >= cell_h, "clear y {clear_y} cell {cell_h}");
                assert_eq!(
                    reserve_around_image(width, height, cell_w, cell_h, seed),
                    (reserve_w, reserve_h)
                );
            }
        }
    }

    #[test]
    fn reserve_matches_client_corner_ray() {
        let (width, height) =
            reserve_around_image(1050.0, 1247.0, 210.0, 1247.0 / 6.0, 1_696_952_925);
        assert!((width - 1234.8).abs() < 0.1, "width {width}");
        assert!((height - 1710.8).abs() < 0.1, "height {height}");
        let (square_w, square_h) = reserve_around_image(800.0, 800.0, 200.0, 200.0, 7);
        assert!((square_w - 1086.2).abs() < 0.1, "square width {square_w}");
        assert!((square_h - 976.0).abs() < 0.1, "square height {square_h}");
    }

    #[test]
    fn different_seeds_can_change_reserve_ratio() {
        let first = reserve_around_image(1600.0, 900.0, 160.0, 150.0, 1);
        let changed = (2..200).any(|seed| {
            let next = reserve_around_image(1600.0, 900.0, 160.0, 150.0, seed);
            (next.0 / next.1 - first.0 / first.1).abs() > 1e-3
        });
        assert!(changed);
    }
}
