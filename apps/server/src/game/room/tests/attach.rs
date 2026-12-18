use super::{room, send};
use crate::proto::game::v1::{UntangleVotePhase, client_envelope};

fn drain_vote_updates(
    rx: &mut tokio::sync::mpsc::UnboundedReceiver<crate::proto::game::v1::StreamFrame>,
) -> usize {
    let mut n = 0;
    while let Ok(frame) = rx.try_recv() {
        if let Some(crate::proto::game::v1::stream_frame::Body::Server(env)) = frame.body
            && matches!(
                env.body,
                Some(crate::proto::game::v1::server_envelope::Body::UntangleVote(
                    _
                ))
            )
        {
            n += 1;
        }
    }
    n
}

#[test]
fn empty_attach_uses_the_creator_name_from_create() {
    let mut st = room(false);
    st.creator_display_name = "tidy-panda".into();
    let (input_tx, _input_rx) = tokio::sync::mpsc::unbounded_channel();
    let (world_tx, _world_rx) = tokio::sync::mpsc::unbounded_channel();
    let (reply, _reply_rx) = tokio::sync::oneshot::channel();
    super::handle_command(
        &mut st,
        super::RoomCommand::Attach {
            player_id: "p1".into(),
            display_name: String::new(),
            out: super::PlayerOut {
                conn_id: 0,
                input_tx,
                world_tx,
                motion_tx: None,
                dual_bidi: true,
                transport: crate::proto::game::v1::TransportKind::Websocket,
            },
            reply,
        },
    );
    assert_eq!(st.players["p1"].display_name, "tidy-panda");
}

#[test]
fn empty_attach_keeps_a_join_name_after_leave() {
    let mut st = room(false);
    let (register_reply, _register_rx) = tokio::sync::oneshot::channel();
    super::handle_command(
        &mut st,
        super::RoomCommand::Register {
            player_id: "p2".into(),
            display_name: "guest-fox".into(),
            reply: register_reply,
        },
    );
    super::handle_command(
        &mut st,
        super::RoomCommand::Detach {
            player_id: "p2".into(),
            explicit_leave: true,
            conn_id: 0,
        },
    );
    assert!(!st.players.contains_key("p2"));
    let (input_tx, _input_rx) = tokio::sync::mpsc::unbounded_channel();
    let (world_tx, _world_rx) = tokio::sync::mpsc::unbounded_channel();
    let (reply, _reply_rx) = tokio::sync::oneshot::channel();
    super::handle_command(
        &mut st,
        super::RoomCommand::Attach {
            player_id: "p2".into(),
            display_name: String::new(),
            out: super::PlayerOut {
                conn_id: 0,
                input_tx,
                world_tx,
                motion_tx: None,
                dual_bidi: true,
                transport: crate::proto::game::v1::TransportKind::Websocket,
            },
            reply,
        },
    );
    assert_eq!(st.players["p2"].display_name, "guest-fox");
}

#[test]
fn stale_detach_does_not_drop_the_new_connection() {
    let mut st = room(false);
    let (input_tx, _input_rx) = tokio::sync::mpsc::unbounded_channel();
    let (world_tx, _world_rx) = tokio::sync::mpsc::unbounded_channel();
    let (reply, _reply_rx) = tokio::sync::oneshot::channel();
    super::handle_command(
        &mut st,
        super::RoomCommand::Attach {
            player_id: "p1".into(),
            display_name: "p1".into(),
            out: super::PlayerOut {
                conn_id: 1,
                input_tx,
                world_tx,
                motion_tx: None,
                dual_bidi: true,
                transport: crate::proto::game::v1::TransportKind::Websocket,
            },
            reply,
        },
    );
    let (input_tx, _input_rx) = tokio::sync::mpsc::unbounded_channel();
    let (world_tx, mut world_rx) = tokio::sync::mpsc::unbounded_channel();
    let (reply, _reply_rx) = tokio::sync::oneshot::channel();
    super::handle_command(
        &mut st,
        super::RoomCommand::Attach {
            player_id: "p1".into(),
            display_name: "p1".into(),
            out: super::PlayerOut {
                conn_id: 2,
                input_tx,
                world_tx,
                motion_tx: None,
                dual_bidi: true,
                transport: crate::proto::game::v1::TransportKind::Websocket,
            },
            reply,
        },
    );
    super::handle_command(
        &mut st,
        super::RoomCommand::Detach {
            player_id: "p1".into(),
            explicit_leave: false,
            conn_id: 1,
        },
    );
    assert!(st.players["p1"].online);
    assert_eq!(st.players["p1"].conn_id, 2);
    assert!(st.players["p1"].out.is_some());
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Passed);
    assert!(drain_vote_updates(&mut world_rx) >= 1);
}
