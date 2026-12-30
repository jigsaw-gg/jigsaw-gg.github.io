//! Dev save document: setup, connected groups, and resting piece poses.
//!
//! Positions in the file are pixels. The live board stores the same poses as
//! quanta (`pixel * MOTION_Q`). A group id is the representative piece index,
//! and the group's x/y/rotation are that piece's pose.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::game::constants::MOTION_Q;
use crate::proto::game::v1::{BoardSnapshot, PieceState, PuzzleSetup};

mod parse;

#[cfg(test)]
mod tests;

pub use parse::parse_document;

const VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveDocument {
    version: u32,
    setup: SaveSetup,
    cols: u32,
    rows: u32,
    groups: Vec<SaveGroup>,
    pieces: Vec<SavePiece>,
    #[serde(default)]
    edge_fixed: bool,
    #[serde(default)]
    edge_group_id: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveSetup {
    image_url: String,
    image_width: u32,
    image_height: u32,
    piece_count: u32,
    seed: u32,
    #[serde(default)]
    rotation_enabled: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveGroup {
    id: u32,
    x: f64,
    y: f64,
    rotation: u32,
    piece_indices: Vec<u32>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavePiece {
    index: u32,
    x: f64,
    y: f64,
    rotation: u32,
    group_id: u32,
    /// Player who joined this piece into its current group. Empty on older saves.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    connected_by_player_id: String,
}

#[derive(Debug)]
pub struct ParsedSave {
    pub setup: PuzzleSetup,
    pub board: BoardSnapshot,
}

pub fn document_from_board(
    setup: &PuzzleSetup,
    cols: u32,
    rows: u32,
    board: &BoardSnapshot,
) -> Result<String, String> {
    let n = piece_count(cols, rows)?;
    if board.pieces.len() != n {
        return Err(format!(
            "board has {} pieces, grid is {cols}x{rows}",
            board.pieces.len()
        ));
    }

    let mut by_index = BTreeMap::<u32, &PieceState>::new();
    let mut by_group: BTreeMap<u32, Vec<&PieceState>> = BTreeMap::new();
    for piece in &board.pieces {
        if piece.piece_index >= n as u32 {
            return Err(format!(
                "piece index {} is outside the grid",
                piece.piece_index
            ));
        }
        if by_index.insert(piece.piece_index, piece).is_some() {
            return Err(format!("duplicate piece index {}", piece.piece_index));
        }
        by_group.entry(piece.group_id).or_default().push(piece);
    }
    if by_index.len() != n {
        return Err("board is missing a piece index".into());
    }

    let mut groups = Vec::with_capacity(by_group.len());
    for (id, members) in by_group {
        let rep = members
            .iter()
            .find(|piece| piece.piece_index == id)
            .copied()
            .ok_or_else(|| format!("group {id} has no representative piece"))?;
        let rotation = rep.rotation;
        if members.iter().any(|piece| piece.rotation != rotation) {
            return Err(format!("group {id} has mixed rotations"));
        }
        let mut piece_indices: Vec<u32> = members.iter().map(|piece| piece.piece_index).collect();
        piece_indices.sort_unstable();
        groups.push(SaveGroup {
            id,
            x: dequantize(rep.x_q),
            y: dequantize(rep.y_q),
            rotation,
            piece_indices,
        });
    }

    let mut pieces: Vec<SavePiece> = board
        .pieces
        .iter()
        .map(|piece| SavePiece {
            index: piece.piece_index,
            x: dequantize(piece.x_q),
            y: dequantize(piece.y_q),
            rotation: piece.rotation,
            group_id: piece.group_id,
            connected_by_player_id: piece.connected_by_player_id.clone(),
        })
        .collect();
    pieces.sort_by_key(|piece| piece.index);

    let doc = SaveDocument {
        version: VERSION,
        setup: SaveSetup::from_proto(setup),
        cols,
        rows,
        groups,
        pieces,
        edge_fixed: board.edge_fixed,
        edge_group_id: board.edge_group_id,
    };
    serde_json::to_string_pretty(&doc).map_err(|err| err.to_string())
}

fn piece_count(cols: u32, rows: u32) -> Result<usize, String> {
    let n = (cols as u64)
        .checked_mul(rows as u64)
        .ok_or_else(|| "grid is too large".to_string())?;
    if n == 0 || n > 10_000 {
        return Err("grid is empty or too large".into());
    }
    Ok(n as usize)
}

fn dequantize(q: i32) -> f64 {
    q as f64 / MOTION_Q as f64
}

fn quantize(px: f64) -> Result<i32, String> {
    if !px.is_finite() {
        return Err("position is not finite".into());
    }
    let scaled = px * MOTION_Q as f64;
    if !scaled.is_finite() || scaled < i32::MIN as f64 || scaled > i32::MAX as f64 {
        return Err("position is out of range".into());
    }
    Ok(scaled.round() as i32)
}

impl SaveSetup {
    fn from_proto(setup: &PuzzleSetup) -> Self {
        Self {
            image_url: setup.image_url.clone(),
            image_width: setup.image_width,
            image_height: setup.image_height,
            piece_count: setup.piece_count,
            seed: setup.seed,
            rotation_enabled: setup.rotation_enabled,
        }
    }

    fn to_proto(&self) -> PuzzleSetup {
        PuzzleSetup {
            image_url: self.image_url.clone(),
            image_width: self.image_width,
            image_height: self.image_height,
            piece_count: self.piece_count,
            seed: self.seed,
            rotation_enabled: self.rotation_enabled,
        }
    }
}
