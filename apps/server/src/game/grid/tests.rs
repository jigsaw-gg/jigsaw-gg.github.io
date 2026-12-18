use std::collections::HashSet;

use prost::Message;

use super::*;
use crate::proto::game::v1::{PieceState, PuzzleSetup};

fn setup(rotation_enabled: bool) -> PuzzleSetup {
    PuzzleSetup {
        image_url: "https://example.test/p.png".into(),
        image_width: 600,
        image_height: 500,
        piece_count: 30,
        seed: 42,
        rotation_enabled,
    }
}

#[test]
fn rotation_off_deals_upright_pieces() {
    let board = initial_board(&setup(false), 6, 5);
    assert_eq!(board.pieces.len(), 30);
    assert!(board.pieces.iter().all(|p| p.rotation == 0));
}

#[test]
fn rotation_on_deals_seeded_orientations_at_same_positions() {
    let plain = initial_board(&setup(false), 6, 5);
    let turned = initial_board(&setup(true), 6, 5);
    assert!(turned.pieces.iter().all(|p| p.rotation < 4));
    let distinct: HashSet<u32> = turned.pieces.iter().map(|p| p.rotation).collect();
    assert!(distinct.len() > 1);
    for (a, b) in plain.pieces.iter().zip(&turned.pieces) {
        assert_eq!(
            (a.piece_index, a.x_q, a.y_q, a.group_id, a.rev),
            (b.piece_index, b.x_q, b.y_q, b.group_id, b.rev)
        );
    }
    assert_eq!(initial_board(&setup(true), 6, 5), turned);
}

#[test]
fn setups_differing_in_rotation_are_not_equivalent() {
    assert!(setups_equivalent(&setup(true), &setup(true)));
    assert!(!setups_equivalent(&setup(false), &setup(true)));
}

#[test]
fn json_round_trips_rotation_fields() {
    let json = serde_json::to_value(setup(true)).unwrap();
    assert_eq!(json["rotationEnabled"], true);
    let back: PuzzleSetup = serde_json::from_value(json).unwrap();
    assert!(back.rotation_enabled);

    let piece = PieceState {
        piece_index: 3,
        x_q: 10,
        y_q: 20,
        group_id: 3,
        rev: 1,
        rotation: 2,
        last_commit_player_id: String::new(),
        connected_by_player_id: String::new(),
    };
    let json = serde_json::to_value(&piece).unwrap();
    assert_eq!(json["rotation"], 2);
    let back: PieceState = serde_json::from_value(json).unwrap();
    assert_eq!(back, piece);
}

#[test]
fn json_without_rotation_fields_decodes_to_defaults() {
    let setup: PuzzleSetup = serde_json::from_str(
        r#"{"imageUrl":"u","imageWidth":600,"imageHeight":500,"pieceCount":30,"seed":1}"#,
    )
    .unwrap();
    assert!(!setup.rotation_enabled);
    let piece: PieceState =
        serde_json::from_str(r#"{"pieceIndex":4,"xQ":1,"yQ":2,"groupId":4,"rev":1}"#).unwrap();
    assert_eq!(piece.rotation, 0);
    assert!(piece.connected_by_player_id.is_empty());
}

#[derive(Clone, PartialEq, ::prost::Message)]
struct LegacyPuzzleSetup {
    #[prost(string, tag = "1")]
    image_url: String,
    #[prost(uint32, tag = "2")]
    image_width: u32,
    #[prost(uint32, tag = "3")]
    image_height: u32,
    #[prost(uint32, tag = "4")]
    piece_count: u32,
    #[prost(uint32, tag = "5")]
    seed: u32,
}

#[derive(Clone, PartialEq, ::prost::Message)]
struct LegacyPieceState {
    #[prost(uint32, tag = "1")]
    piece_index: u32,
    #[prost(int32, tag = "2")]
    x_q: i32,
    #[prost(int32, tag = "3")]
    y_q: i32,
    #[prost(uint32, tag = "4")]
    group_id: u32,
    #[prost(uint32, tag = "5")]
    rev: u32,
}

#[test]
fn legacy_protobuf_decodes_to_defaults() {
    let bytes = LegacyPuzzleSetup {
        image_url: "u".into(),
        image_width: 600,
        image_height: 500,
        piece_count: 30,
        seed: 9,
    }
    .encode_to_vec();
    let setup = PuzzleSetup::decode(bytes.as_slice()).unwrap();
    assert_eq!(setup.seed, 9);
    assert!(!setup.rotation_enabled);

    let bytes = LegacyPieceState {
        piece_index: 5,
        x_q: -7,
        y_q: 8,
        group_id: 5,
        rev: 3,
    }
    .encode_to_vec();
    let piece = PieceState::decode(bytes.as_slice()).unwrap();
    assert_eq!((piece.piece_index, piece.x_q, piece.rev), (5, -7, 3));
    assert_eq!(piece.rotation, 0);
    assert!(piece.connected_by_player_id.is_empty());
}
