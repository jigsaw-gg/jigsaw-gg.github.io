use super::*;
use crate::game::grid::choose_grid;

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
        connected_by_player_id: String::new(),
    }
}

fn board(pieces: Vec<PieceState>) -> BoardSnapshot {
    BoardSnapshot {
        board_rev: 8,
        pieces,
        edge_fixed: false,
        edge_group_id: 0,
    }
}

#[test]
fn round_trip_keeps_groups_and_positions() {
    let setup = setup(false);
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    assert_eq!((cols, rows), (3, 2));
    let mut pieces = vec![
        piece(0, 64, 96, 0, 0),
        piece(1, 64 + 320, 96, 0, 0),
        piece(2, 10, 20, 2, 0),
        piece(3, 30, 40, 3, 0),
        piece(4, 50, 60, 4, 0),
        piece(5, 70, 80, 5, 0),
    ];
    pieces[0].connected_by_player_id = "kos".into();
    pieces[1].connected_by_player_id = "kos".into();
    let source = board(pieces);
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
        assert_eq!(got.connected_by_player_id, want.connected_by_player_id);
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
