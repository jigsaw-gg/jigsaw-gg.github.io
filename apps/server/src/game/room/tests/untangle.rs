use super::super::untangle_tally::vote_update;
use super::{attach, room, send};
use crate::proto::game::v1::{
    CastUntangleVote, SetUntangleVoteConfig, UntangleVoteConfig, UntangleVotePhase, VetoUntangle,
    client_envelope,
};

#[test]
fn solo_request_untangles_immediately() {
    let mut st = room(false);
    let _rx = attach(&mut st, "p1");
    let before: Vec<_> = st
        .board
        .pieces
        .iter()
        .map(|p| (p.piece_index, p.x_q, p.y_q))
        .collect();
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Passed);
    let after: Vec<_> = st
        .board
        .pieces
        .iter()
        .map(|p| (p.piece_index, p.x_q, p.y_q))
        .collect();
    assert_ne!(before, after);
}

#[test]
fn two_players_need_both_yes_votes_at_eighty_percent() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Open);
    send(
        &mut st,
        "p1",
        client_envelope::Body::CastUntangleVote(CastUntangleVote { approve: true }),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Passed);
}

#[test]
fn creator_veto_can_reject_a_passing_tally() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    send(
        &mut st,
        "p1",
        client_envelope::Body::VetoUntangle(VetoUntangle { approve: false }),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Failed);
}

#[test]
fn open_vote_lists_the_creator_name_before_they_vote() {
    let mut st = room(false);
    st.creator_display_name = "tidy-panda".into();
    let _a = attach(&mut st, "p1");
    st.players.get_mut("p1").unwrap().display_name = "tidy-panda".into();
    let _b = attach(&mut st, "p2");
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    let update = vote_update(&st);
    let creator = update
        .voters
        .iter()
        .find(|voter| voter.player_id == "p1")
        .expect("creator is an eligible voter");
    assert_eq!(creator.display_name, "tidy-panda");
    assert_eq!(creator.choice, 0);
    assert!(update.voters.iter().any(|voter| voter.player_id == "p2"));
}

#[test]
fn non_creator_cannot_change_vote_config() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    send(
        &mut st,
        "p2",
        client_envelope::Body::SetUntangleVoteConfig(SetUntangleVoteConfig {
            config: Some(UntangleVoteConfig {
                approval_percent: 50,
                timeout_ms: 10_000,
            }),
        }),
    );
    assert_eq!(st.untangle_config.approval_percent, 80);
    send(
        &mut st,
        "p1",
        client_envelope::Body::SetUntangleVoteConfig(SetUntangleVoteConfig {
            config: Some(UntangleVoteConfig {
                approval_percent: 50,
                timeout_ms: 10_000,
            }),
        }),
    );
    assert_eq!(st.untangle_config.approval_percent, 50);
}

#[test]
fn default_vote_timeout_is_sixty_seconds() {
    let st = room(false);
    assert_eq!(st.untangle_config.timeout_ms, 60_000);
}

#[test]
fn timeout_cancels_the_vote_and_clears_ballots() {
    let mut st = room(false);
    let _a = attach(&mut st, "p1");
    let _b = attach(&mut st, "p2");
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Open);
    assert!(!st.untangle_vote.ballots.is_empty());
    st.untangle_vote.deadline_ms = 0;
    super::super::untangle_vote::tick_vote(&mut st);
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Idle);
    assert!(st.untangle_vote.ballots.is_empty());
    assert_eq!(
        st.untangle_vote.resolution,
        crate::proto::game::v1::UntangleVoteResolution::Timeout
    );
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Open);
}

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
fn request_during_open_vote_rebroadcasts() {
    let mut st = room(false);
    let mut a = super::attach_world(&mut st, "p1");
    let mut b = super::attach_world(&mut st, "p2");
    drain_vote_updates(&mut a);
    drain_vote_updates(&mut b);
    send(
        &mut st,
        "p2",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Open);
    let ballots = st.untangle_vote.ballots.clone();
    assert_eq!(drain_vote_updates(&mut a), 1);
    assert_eq!(drain_vote_updates(&mut b), 1);
    send(
        &mut st,
        "p1",
        client_envelope::Body::RequestUntangle(Default::default()),
    );
    assert_eq!(st.untangle_vote.phase, UntangleVotePhase::Open);
    assert_eq!(st.untangle_vote.ballots, ballots);
    assert_eq!(drain_vote_updates(&mut a), 1);
    assert_eq!(drain_vote_updates(&mut b), 1);
}
