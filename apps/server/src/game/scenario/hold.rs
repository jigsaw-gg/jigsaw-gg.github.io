//! Fake remote that claims one piece, shifts it half a cell to the right, and keeps holding.

use super::script::{GrabScript, HeldKnot, ScriptPose};

const CLAIM_MS: f32 = 200.0;
const MOVE_MS: f32 = 1_200.0;

#[derive(Debug)]
pub(crate) struct HoldPlay {
    piece: HoldPiece,
    claimed: bool,
}

#[derive(Debug, Clone, Copy)]
struct HoldPiece {
    index: u32,
    /// Piece origin. `MoveHeld` carries this pose, not the center.
    from: (f32, f32),
    to: (f32, f32),
    half: (f32, f32),
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct HoldStep {
    pub pose: ScriptPose,
    pub grab: Option<GrabScript>,
}

impl HoldPlay {
    /// `pieces` are unheld piece origins. Picks the top-left origin, then
    /// drags that piece right by `dx`. The cursor sits on the piece center.
    pub(crate) fn new(
        pieces: &[(u32, f32, f32)],
        dx: f32,
        cell_w: f32,
        cell_h: f32,
    ) -> Option<Self> {
        let piece = pieces.iter().copied().min_by(|a, b| {
            a.2.total_cmp(&b.2)
                .then(a.1.total_cmp(&b.1))
                .then(a.0.cmp(&b.0))
        })?;
        Some(Self {
            piece: HoldPiece {
                index: piece.0,
                from: (piece.1, piece.2),
                to: (piece.1 + dx, piece.2),
                half: (cell_w * 0.5, cell_h * 0.5),
            },
            claimed: false,
        })
    }

    pub(crate) fn step(&mut self, elapsed_ms: f32) -> HoldStep {
        let (held_at, vx) = if elapsed_ms < CLAIM_MS {
            (self.piece.from, 0.0)
        } else if elapsed_ms < CLAIM_MS + MOVE_MS {
            let u = ((elapsed_ms - CLAIM_MS) / MOVE_MS).clamp(0.0, 1.0);
            let dur_s = (MOVE_MS / 1000.0).max(0.001);
            (
                (
                    self.piece.from.0 + (self.piece.to.0 - self.piece.from.0) * u,
                    self.piece.from.1,
                ),
                (self.piece.to.0 - self.piece.from.0) / dur_s,
            )
        } else {
            (self.piece.to, 0.0)
        };
        let cursor = (held_at.0 + self.piece.half.0, held_at.1 + self.piece.half.1);
        let claim = !self.claimed;
        if claim {
            self.claimed = true;
        }
        HoldStep {
            pose: ScriptPose {
                x: cursor.0,
                y: cursor.1,
                vx,
                vy: 0.0,
                drop_once: false,
                grab: None,
            },
            grab: Some(GrabScript {
                piece_index: self.piece.index,
                claim,
                release: false,
                held: if elapsed_ms >= CLAIM_MS {
                    Some(HeldKnot {
                        x: held_at.0,
                        y: held_at.1,
                        vx,
                        vy: 0.0,
                        client_time_ms: elapsed_ms.round().max(0.0) as u32,
                    })
                } else {
                    None
                },
            }),
        }
    }
}
