use super::*;
use crate::proto::game::v1::{
    CreateGameRequest, JoinGameRequest, PuzzleSetup, TransportPreference,
};

fn request(rotation_enabled: bool) -> CreateGameRequest {
    CreateGameRequest {
        game_id: "rot-game".into(),
        creator_player_id: "p1".into(),
        creator_display_name: "P1".into(),
        setup: Some(PuzzleSetup {
            image_url: "https://example.test/p.png".into(),
            image_width: 600,
            image_height: 500,
            piece_count: 30,
            seed: 5,
            rotation_enabled,
        }),
        save_json: String::new(),
        visual_scenario: 0,
    }
}

#[tokio::test]
async fn create_with_different_rotation_mode_conflicts() {
    let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
    let created = store.create_game(request(true)).unwrap();
    assert!(created.setup.unwrap().rotation_enabled);
    assert!(store.create_game(request(true)).is_ok());
    assert!(matches!(
        store.create_game(request(false)),
        Err(StoreError::Conflict(_))
    ));
    assert!(
        store
            .get_game("rot-game")
            .unwrap()
            .setup
            .unwrap()
            .rotation_enabled
    );
}

#[tokio::test]
async fn save_round_trip_restores_groups_and_positions() {
    let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
    let created = store.create_game(request(false)).unwrap();
    let join = JoinGameRequest {
        game_id: created.game_id.clone(),
        player_id: "p1".into(),
        display_name: "P1".into(),
        preferred_transport: TransportPreference::Websocket as i32,
        observer: false,
    };
    let joined = store.join_game(join).await.unwrap();
    let live = joined.board.unwrap();
    let saved = store.save_game(&created.game_id, "p1").await.unwrap();
    assert!(saved.filename.ends_with(".json"));

    let loaded_id = "loaded";
    store
        .create_game(CreateGameRequest {
            game_id: loaded_id.into(),
            creator_player_id: "p2".into(),
            creator_display_name: "P2".into(),
            setup: created.setup.clone(),
            save_json: saved.save_json,
            visual_scenario: 0,
        })
        .unwrap();
    let restored = store
        .join_game(JoinGameRequest {
            game_id: loaded_id.into(),
            player_id: "p2".into(),
            display_name: "P2".into(),
            preferred_transport: TransportPreference::Websocket as i32,
            observer: false,
        })
        .await
        .unwrap()
        .board
        .unwrap();
    assert_eq!(restored.pieces.len(), live.pieces.len());
    for (got, want) in restored.pieces.iter().zip(&live.pieces) {
        assert_eq!(got.piece_index, want.piece_index);
        assert_eq!(
            (got.x_q, got.y_q, got.group_id),
            (want.x_q, want.y_q, want.group_id)
        );
        assert_eq!(got.rotation, want.rotation);
    }
}

#[tokio::test]
async fn save_rejects_a_player_who_has_not_joined() {
    let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
    let created = store.create_game(request(false)).unwrap();
    assert!(matches!(
        store.save_game(&created.game_id, "p1").await,
        Err(StoreError::NotFound)
    ));
    store
        .join_game(JoinGameRequest {
            game_id: created.game_id.clone(),
            player_id: "p1".into(),
            display_name: "P1".into(),
            preferred_transport: 0,
            observer: false,
        })
        .await
        .unwrap();
    assert!(matches!(
        store.save_game(&created.game_id, "other").await,
        Err(StoreError::Invalid(_))
    ));
}

#[tokio::test]
async fn create_rejects_a_save_whose_setup_disagrees() {
    let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
    let created = store.create_game(request(false)).unwrap();
    let setup = created.setup.unwrap();
    let board = crate::game::grid::initial_board(&setup, created.cols, created.rows);
    let save_json =
        crate::game::save::document_from_board(&setup, created.cols, created.rows, &board).unwrap();
    let mut other = setup.clone();
    other.seed = other.seed.wrapping_add(1);
    let err = store.create_game(CreateGameRequest {
        game_id: "other".into(),
        creator_player_id: "p1".into(),
        creator_display_name: "P1".into(),
        setup: Some(other),
        save_json,
        visual_scenario: 0,
    });
    assert!(matches!(err, Err(StoreError::Invalid(_))));
}

#[tokio::test]
async fn observer_join_is_omitted_from_the_player_list() {
    let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
    let created = store.create_game(request(false)).unwrap();
    store
        .join_game(JoinGameRequest {
            game_id: created.game_id.clone(),
            player_id: "p1".into(),
            display_name: "P1".into(),
            preferred_transport: 0,
            observer: false,
        })
        .await
        .unwrap();
    let watched = store
        .join_game(JoinGameRequest {
            game_id: created.game_id.clone(),
            player_id: "watch".into(),
            display_name: String::new(),
            preferred_transport: 0,
            observer: true,
        })
        .await
        .unwrap();
    assert!(watched.observer);
    assert_eq!(watched.players.len(), 1);
    assert_eq!(watched.players[0].player_id, "p1");
    assert!(watched.play.unwrap().websocket_path.contains("observer=1"));
    assert!(matches!(
        store.save_game(&created.game_id, "watch").await,
        Err(StoreError::Invalid(_))
    ));
}
