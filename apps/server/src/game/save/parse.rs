use std::collections::{BTreeMap, BTreeSet, HashSet};

use super::{ParsedSave, SaveDocument, VERSION, piece_count, quantize};
use crate::game::grid::{choose_grid, validate_setup};
use crate::proto::game::v1::{BoardSnapshot, PieceState};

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
            connected_by_player_id: piece.connected_by_player_id.clone(),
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
            edge_fixed: doc.edge_fixed,
            edge_group_id: doc.edge_group_id,
        },
    })
}
