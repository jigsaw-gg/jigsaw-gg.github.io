//! Squared-Euclidean nearest feature for a binary block mask.

/// For every cell, the coordinates of the nearest `true` cell.
/// `None` when the mask has no features.
pub(super) fn nearest_feature(
    feature: &[bool],
    width: usize,
    height: usize,
) -> Vec<Option<(i32, i32)>> {
    let mut out = vec![None; width.saturating_mul(height)];
    if width == 0 || height == 0 || feature.len() < width * height {
        return out;
    }

    let mut vertical = vec![None; width * height];
    for x in 0..width {
        let mut prev = None;
        for y in 0..height {
            if feature[y * width + x] {
                prev = Some(y);
            }
            vertical[y * width + x] = prev;
        }
        let mut next = None;
        for y in (0..height).rev() {
            if feature[y * width + x] {
                next = Some(y);
            }
            let index = y * width + x;
            vertical[index] = nearer(y, vertical[index], next);
        }
    }

    let inf = i64::MAX / 4;
    let mut column_cost = vec![inf; width];
    for y in 0..height {
        for x in 0..width {
            column_cost[x] = match vertical[y * width + x] {
                Some(source_y) => {
                    let dy = y as i64 - source_y as i64;
                    dy * dy
                }
                None => inf,
            };
        }
        let source_x = lower_envelope(&column_cost);
        for x in 0..width {
            let Some(qx) = source_x[x] else {
                continue;
            };
            let Some(source_y) = vertical[y * width + qx] else {
                continue;
            };
            out[y * width + x] = Some((qx as i32, source_y as i32));
        }
    }
    out
}

fn nearer(y: usize, left: Option<usize>, right: Option<usize>) -> Option<usize> {
    match (left, right) {
        (Some(a), Some(b)) => {
            if y.abs_diff(a) <= y.abs_diff(b) {
                Some(a)
            } else {
                Some(b)
            }
        }
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    }
}

/// Index of the parabola that owns each position. `None` where every site is empty.
fn lower_envelope(cost: &[i64]) -> Vec<Option<usize>> {
    let n = cost.len();
    let mut site = vec![0usize; n];
    let mut bound = vec![0i64; n + 1];
    let mut count = 0usize;
    site[0] = 0;
    bound[0] = i64::MIN / 4;
    bound[1] = i64::MAX / 4;
    for q in 1..n {
        let mut crossing = parabola_cross(site[count], cost[site[count]], q, cost[q]);
        while crossing <= bound[count] {
            if count == 0 {
                break;
            }
            count -= 1;
            crossing = parabola_cross(site[count], cost[site[count]], q, cost[q]);
        }
        count += 1;
        site[count] = q;
        bound[count] = crossing;
        bound[count + 1] = i64::MAX / 4;
    }

    let mut owner = vec![None; n];
    let mut envelope = 0usize;
    let empty = i64::MAX / 8;
    for (q, slot) in owner.iter_mut().enumerate() {
        while bound[envelope + 1] < q as i64 {
            envelope += 1;
        }
        let chosen = site[envelope];
        if cost[chosen] < empty {
            *slot = Some(chosen);
        }
    }
    owner
}

fn parabola_cross(left: usize, left_cost: i64, right: usize, right_cost: i64) -> i64 {
    let left = left as i64;
    let right = right as i64;
    let numer = (right_cost - left_cost) + right * right - left * left;
    let denom = 2 * (right - left);
    numer.div_euclid(denom)
}

#[cfg(test)]
mod tests {
    use super::nearest_feature;

    #[test]
    fn nearest_cell_is_the_only_feature() {
        let mut mask = vec![false; 25];
        mask[0] = true;
        let nearest = nearest_feature(&mask, 5, 5);
        assert_eq!(nearest[4 * 5 + 3], Some((0, 0)));
        assert_eq!(nearest[0], Some((0, 0)));
    }

    #[test]
    fn empty_mask_has_no_source() {
        let nearest = nearest_feature(&vec![false; 6], 3, 2);
        assert!(nearest.iter().all(|cell| cell.is_none()));
    }
}
