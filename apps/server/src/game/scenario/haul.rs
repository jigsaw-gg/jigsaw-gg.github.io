//! Fake remote that shifts each piece half an image-width to the right.

use super::script::{GrabScript, HeldKnot, ScriptPose};

/// One piece: claim, drag, release.
pub(crate) const PIECE_MS: f32 = 3_000.0;
const CLAIM_MS: f32 = 200.0;
const RELEASE_MS: f32 = 2_700.0;

#[derive(Debug)]
pub(crate) struct HaulPlay {
    pieces: Vec<HaulPiece>,
    next: usize,
    claimed: bool,
    released: bool,
}

#[derive(Debug, Clone, Copy)]
struct HaulPiece {
    index: u32,
    from: (f32, f32),
    to: (f32, f32),
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct HaulStep {
    pub pose: ScriptPose,
    pub grab: Option<GrabScript>,
}

impl HaulPlay {
    pub(crate) fn new(pieces: &[(u32, f32, f32)], image_width: f32) -> Self {
        let dx = image_width * 0.5;
        let mut haul: Vec<HaulPiece> = pieces
            .iter()
            .map(|&(index, x, y)| HaulPiece {
                index,
                from: (x, y),
                to: (x + dx, y),
            })
            .collect();
        haul.sort_by_key(|piece| piece.index);
        Self {
            pieces: haul,
            next: 0,
            claimed: false,
            released: false,
        }
    }

    pub(crate) fn step(&mut self, elapsed_ms: f32) -> Option<HaulStep> {
        if self.next >= self.pieces.len() {
            let last = self.pieces.last()?;
            return Some(HaulStep {
                pose: still(last.to),
                grab: None,
            });
        }
        let piece = self.pieces[self.next];
        let local = elapsed_ms - (self.next as f32) * PIECE_MS;
        if local >= PIECE_MS {
            self.next += 1;
            self.claimed = false;
            self.released = false;
            return self.step(elapsed_ms);
        }
        let (at, vx) = if local < CLAIM_MS {
            (piece.from, 0.0)
        } else if local < RELEASE_MS {
            let u = ((local - CLAIM_MS) / (RELEASE_MS - CLAIM_MS)).clamp(0.0, 1.0);
            let dur_s = ((RELEASE_MS - CLAIM_MS) / 1000.0).max(0.001);
            (
                (
                    piece.from.0 + (piece.to.0 - piece.from.0) * u,
                    piece.from.1 + (piece.to.1 - piece.from.1) * u,
                ),
                (piece.to.0 - piece.from.0) / dur_s,
            )
        } else {
            (piece.to, 0.0)
        };
        let mut grab = None;
        if !self.released {
            let claim = !self.claimed && local >= 0.0;
            if claim {
                self.claimed = true;
            }
            let release = local >= RELEASE_MS;
            if release {
                self.released = true;
            }
            grab = Some(GrabScript {
                piece_index: piece.index,
                claim: claim && !release,
                release,
                held: if release {
                    Some(held_knot(piece.to, 0.0, elapsed_ms))
                } else if local >= CLAIM_MS {
                    Some(held_knot(at, vx, elapsed_ms))
                } else {
                    None
                },
            });
        }
        Some(HaulStep {
            pose: ScriptPose {
                x: at.0,
                y: at.1,
                vx,
                vy: 0.0,
                drop_once: false,
                grab: None,
            },
            grab,
        })
    }
}

fn still(at: (f32, f32)) -> ScriptPose {
    ScriptPose {
        x: at.0,
        y: at.1,
        vx: 0.0,
        vy: 0.0,
        drop_once: false,
        grab: None,
    }
}

fn held_knot(at: (f32, f32), vx: f32, elapsed_ms: f32) -> HeldKnot {
    HeldKnot {
        x: at.0,
        y: at.1,
        vx,
        vy: 0.0,
        client_time_ms: elapsed_ms.round().max(0.0) as u32,
    }
}
