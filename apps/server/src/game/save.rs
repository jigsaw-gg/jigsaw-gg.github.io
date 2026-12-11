//! Dev save document: setup, connected groups, and resting piece poses.
//!
//! Positions in the file are pixels. The live board stores the same poses as
//! quanta (`pixel * MOTION_Q`). A group id is the representative piece index,
//! and the group's x/y/rotation are that piece's pose.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use serde::{Deserialize, Serialize};

use crate::game::constants::MOTION_Q;
use crate::game::grid::{choose_grid, validate_setup};
use crate::proto::game::v1::{BoardSnapshot, PieceState, PuzzleSetup};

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
    };
    serde_json::to_string_pretty(&doc).map_err(|err| err.to_string())
}

pub fn parse_document(json: &str) -> Result<ParsedSave, String> {
    let doc: SaveDocument = serde_json::from_str(json).map_err(|err| err.to_string())?;
    if doc.version != VERSION {
        return Err(format!("unsupported save version {}", doc.version));
    }
    let setup = doc.setup.to_proto();
    validate_setup(&setup)?;
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    if cols != doc.cols || rows != doc.rows {
        return Err(format!(
            "save grid {}x{} does not match setup grid {cols}x{rows}",
            doc.cols, doc.rows
        ));
    }
    let n = piece_count(cols, rows)?;
    if doc.pieces.len() != n {
        return Err(format!(
            "save has {} pieces, grid is {cols}x{rows}",
            doc.pieces.len()
        ));
    }

    let mut seen = HashSet::with_capacity(n);
    let mut pieces_by_index = vec![None; n];
    let mut members_of: BTreeMap<u32, BTreeSet<u32>> = BTreeMap::new();
    for piece in &doc.pieces {
        if piece.index >= n as u32 || !seen.insert(piece.index) {
            return Err(format!(
                "piece index {} is missing or duplicated",
                piece.index
            ));
        }
        if piece.rotation > 3 {
            return Err(format!(
                "piece {} rotation {} is outside 0..3",
                piece.index, piece.rotation
            ));
        }
        if !setup.rotation_enabled && piece.rotation != 0 {
            return Err(format!(
                "piece {} is rotated but rotation is disabled",
                piece.index
            ));
        }
        let x_q = quantize(piece.x)?;
        let y_q = quantize(piece.y)?;
        members_of
            .entry(piece.group_id)
            .or_default()
            .insert(piece.index);
        pieces_by_index[piece.index as usize] = Some(PieceState {
            piece_index: piece.index,
            x_q,
            y_q,
            group_id: piece.group_id,
            rev: 1,
            rotation: piece.rotation,
            last_commit_player_id: String::new(),
        });
    }

    let mut listed_groups = HashSet::with_capacity(doc.groups.len());
    for group in &doc.groups {
        if !listed_groups.insert(group.id) {
            return Err(format!("duplicate group {}", group.id));
        }
        if group.rotation > 3 {
            return Err(format!(
                "group {} rotation {} is outside 0..3",
                group.id, group.rotation
            ));
        }
        let expected = members_of
            .get(&group.id)
            .ok_or_else(|| format!("group {} is not used by any piece", group.id))?;
        let listed: BTreeSet<u32> = group.piece_indices.iter().copied().collect();
        if listed.len() != group.piece_indices.len() || &listed != expected {
            return Err(format!(
                "group {} members do not match its pieces",
                group.id
            ));
        }
        if !listed.contains(&group.id) {
            return Err(format!(
                "group {} does not contain its representative",
                group.id
            ));
        }
        let rep = pieces_by_index[group.id as usize]
            .as_ref()
            .ok_or_else(|| format!("group {id} representative is missing", id = group.id))?;
        if rep.rotation != group.rotation {
            return Err(format!(
                "group {} rotation does not match its pieces",
                group.id
            ));
        }
        let group_x = quantize(group.x)?;
        let group_y = quantize(group.y)?;
        if group_x != rep.x_q || group_y != rep.y_q {
            return Err(format!(
                "group {} position does not match its representative piece",
                group.id
            ));
        }
        for index in &listed {
            let piece = pieces_by_index[*index as usize]
                .as_ref()
                .expect("index was inserted");
            if piece.rotation != group.rotation {
                return Err(format!("group {} has mixed rotations", group.id));
            }
        }
    }
    if listed_groups.len() != members_of.len() {
        return Err("a piece group is missing from the group list".into());
    }

    let pieces = pieces_by_index.into_iter().flatten().collect();
    Ok(ParsedSave {
        setup,
        board: BoardSnapshot {
            board_rev: 1,
            pieces,
        },
    })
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

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(rotation_enabled: bool) -> PuzzleSetup {
        PuzzleSetup {
            image_url: "https://example.test/p.png".into(),
            image_width: 600,
            image_height: 400,
            piece_count: 6,
            seed: 9,
            rotation_enabled,
        }
    }

    fn piece(index: u32, x_q: i32, y_q: i32, group_id: u32, rotation: u32) -> PieceState {
        PieceState {
            piece_index: index,
            x_q,
            y_q,
            group_id,
            rev: 4,
            rotation,
            last_commit_player_id: "mover".into(),
        }
    }

    fn board(pieces: Vec<PieceState>) -> BoardSnapshot {
        BoardSnapshot {
            board_rev: 8,
            pieces,
        }
    }

    #[test]
    fn round_trip_keeps_groups_and_positions() {
        let setup = setup(false);
        let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
        assert_eq!((cols, rows), (3, 2));
        let source = board(vec![
            piece(0, 64, 96, 0, 0),
            piece(1, 64 + 320, 96, 0, 0),
            piece(2, 10, 20, 2, 0),
            piece(3, 30, 40, 3, 0),
            piece(4, 50, 60, 4, 0),
            piece(5, 70, 80, 5, 0),
        ]);
        let json = document_from_board(&setup, cols, rows, &source).unwrap();
        let parsed = parse_document(&json).unwrap();
        assert!(crate::game::grid::setups_equivalent(&parsed.setup, &setup));
        assert_eq!(parsed.board.board_rev, 1);
        for (got, want) in parsed.board.pieces.iter().zip(&source.pieces) {
            assert_eq!(got.piece_index, want.piece_index);
            assert_eq!((got.x_q, got.y_q), (want.x_q, want.y_q));
            assert_eq!(got.group_id, want.group_id);
            assert_eq!(got.rotation, want.rotation);
            assert_eq!(got.rev, 1);
            assert!(got.last_commit_player_id.is_empty());
        }
    }

    #[test]
    fn rejects_group_position_that_disagrees_with_its_piece() {
        let setup = setup(false);
        let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
        let source = board((0..6).map(|i| piece(i, 32, 32, i, 0)).collect());
        let json = document_from_board(&setup, cols, rows, &source).unwrap();
        let mut doc: serde_json::Value = serde_json::from_str(&json).unwrap();
        doc["groups"][0]["x"] = serde_json::json!(9.0);
        let err = parse_document(&doc.to_string()).unwrap_err();
        assert!(err.contains("position"), "{err}");
    }

    #[test]
    fn rejects_rotation_when_the_option_is_off() {
        let setup = setup(true);
        let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
        let source = board((0..6).map(|i| piece(i, 32 * i as i32, 64, i, 1)).collect());
        let json = document_from_board(&setup, cols, rows, &source).unwrap();
        let mut doc: serde_json::Value = serde_json::from_str(&json).unwrap();
        doc["setup"]["rotationEnabled"] = serde_json::json!(false);
        let err = parse_document(&doc.to_string()).unwrap_err();
        assert!(err.contains("rotation"), "{err}");
    }
}
