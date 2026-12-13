fn place(slots: &mut Vec<(f32, f32)>, count: usize, x: f32, y: f32) -> bool {
    if slots.len() >= count {
        return false;
    }
    slots.push((x, y));
    slots.len() < count
}

fn center_out(xs: &[f32]) -> Vec<f32> {
    if xs.is_empty() {
        return Vec::new();
    }
    let mid = xs.len() / 2;
    let mut out = Vec::with_capacity(xs.len());
    out.push(xs[mid]);
    for d in 1..=xs.len() {
        if mid >= d {
            out.push(xs[mid - d]);
        }
        if mid + d < xs.len() {
            out.push(xs[mid + d]);
        }
        if out.len() >= xs.len() {
            break;
        }
    }
    out.truncate(xs.len());
    out
}

pub(super) fn slots_around_reserve(
    count: usize,
    reserve_w: f32,
    reserve_h: f32,
    cell_w: f32,
    cell_h: f32,
    gap_x: f32,
    gap_y: f32,
) -> Vec<(f32, f32)> {
    let mut slots = Vec::with_capacity(count);
    if count == 0 {
        return slots;
    }

    let slot_w = cell_w + gap_x;
    let slot_h = cell_h + gap_y;
    let inset_x = reserve_w / 2.0 + gap_x;
    let inset_y = reserve_h / 2.0 + gap_y;
    let left_x = -inset_x - cell_w;
    let right_x = inset_x;
    let top_y = -inset_y - cell_h;
    let bottom_y = inset_y;
    let span_w = right_x + cell_w - left_x;
    let count_x = ((span_w + gap_x) / slot_w).floor().max(2.0) as usize;
    let extra_x = (span_w - (count_x as f32 * cell_w + (count_x as f32 - 1.0) * gap_x)).max(0.0);
    let pitch_x = cell_w + gap_x + extra_x / (count_x as f32 - 1.0).max(1.0);
    let mut xs: Vec<f32> = (0..count_x).map(|i| left_x + i as f32 * pitch_x).collect();

    let side_top = top_y + cell_h + gap_y;
    let side_span = bottom_y - gap_y - side_top;
    let count_y = ((side_span + gap_y) / slot_h).floor().max(0.0) as usize;
    let mut ys = vec![top_y];
    if count_y > 0 {
        let extra_y =
            (side_span - (count_y as f32 * cell_h + (count_y as f32 - 1.0) * gap_y)).max(0.0);
        let pitch_y = if count_y == 1 {
            0.0
        } else {
            cell_h + gap_y + extra_y / (count_y as f32 - 1.0)
        };
        let offset_y = if count_y == 1 { extra_y / 2.0 } else { 0.0 };
        for i in 0..count_y {
            ys.push(side_top + offset_y + i as f32 * pitch_y);
        }
    }
    ys.push(bottom_y);

    // Top row L→R, bottom R→L, then sides.
    for &x in &xs {
        if !place(&mut slots, count, x, top_y) {
            return slots;
        }
    }
    for &x in xs.iter().rev() {
        if !place(&mut slots, count, x, bottom_y) {
            return slots;
        }
    }
    for &y in ys.iter().take(ys.len().saturating_sub(1)).skip(1).rev() {
        if !place(&mut slots, count, right_x, y) {
            return slots;
        }
    }
    for &y in ys.iter().take(ys.len().saturating_sub(1)).skip(1) {
        if !place(&mut slots, count, left_x, y) {
            return slots;
        }
    }

    for _guard in 0..=count {
        if slots.len() >= count {
            break;
        }
        let outer_left = xs[0] - (cell_w + gap_x);
        let outer_right = xs[xs.len() - 1] + (cell_w + gap_x);
        for &y in &ys {
            if !place(&mut slots, count, outer_left, y) {
                return slots;
            }
            if !place(&mut slots, count, outer_right, y) {
                return slots;
            }
        }
        xs = {
            let mut next = vec![outer_left];
            next.extend_from_slice(&xs);
            next.push(outer_right);
            next
        };
        let above_y = ys[0] - (cell_h + gap_y);
        for &x in &center_out(&xs) {
            if !place(&mut slots, count, x, above_y) {
                return slots;
            }
        }
        ys.insert(0, above_y);
        let below_y = ys[ys.len() - 1] + (cell_h + gap_y);
        for &x in &center_out(&xs) {
            if !place(&mut slots, count, x, below_y) {
                return slots;
            }
        }
        ys.push(below_y);
    }

    slots
}
