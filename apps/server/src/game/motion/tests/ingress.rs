use super::super::*;
use super::sample;

#[test]
fn relative_without_basis_is_ignored() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(false, false, false, 10.0, 20.0), 1.0);
    assert!(!t.has_sample);
    assert!(t.to_sample().hide);
}

#[test]
fn absolute_then_relative_accumulates() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 100.0, 50.0), 1.0);
    t.push_sample(&sample(false, false, false, 5.0, -2.0), 2.0);
    assert!(t.has_sample);
    // Relative deltas resolve against the prior knot basis immediately.
    assert!((t.basis_x - 105.0).abs() < 1e-3);
    assert!((t.basis_y - 48.0).abs() < 1e-3);
    // Finish correction before trajectory idle-clamp stops the blend (~180 ms).
    t.advance_to(2.0 + 100.0);
    assert!((t.x - 105.0).abs() < 1e-3);
    assert!((t.y - 48.0).abs() < 1e-3);
}

#[test]
fn anchor_forces_absolute_even_when_absolute_false() {
    let mut t = Trajectory::default();
    // Would be ignored as relative without basis if anchor were not absolute.
    t.push_sample(&sample(false, true, false, 40.0, 60.0), 1.0);
    assert!(t.has_sample);
    assert!((t.x - 40.0).abs() < 1e-3);
    assert!((t.y - 60.0).abs() < 1e-3);
}

#[test]
fn hide_clears_basis_so_relative_needs_absolute_again() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 10.0, 10.0), 1.0);
    t.push_sample(&sample(true, false, true, 0.0, 0.0), 2.0);
    assert!(!t.has_sample);
    assert!(t.hide);
    t.push_sample(&sample(false, false, false, 3.0, 3.0), 3.0);
    assert!(!t.has_sample);
    t.push_sample(&sample(true, false, false, 7.0, 8.0), 4.0);
    assert!(t.has_sample);
    assert!((t.x - 7.0).abs() < 1e-3);
    assert!((t.y - 8.0).abs() < 1e-3);
}
