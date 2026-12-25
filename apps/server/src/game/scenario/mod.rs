//! Dev visual scenarios. A fake remote pointer, started after a human joins,
//! moves once, and three seconds pass. See `VisualScenario` in `game.proto`.

use std::time::{Duration, Instant};

use crate::proto::game::v1::VisualScenario;
use script::{BoardGeom, script};
use storm::StormPlay;

pub(crate) use script::GrabScript;
pub(crate) use storm::StormLink;

mod script;
mod storm;

#[cfg(test)]
mod tests;

pub(crate) use script::board_geom;

pub(crate) const SCENARIO_BOT_ID: &str = "ZZZZZ";
pub(crate) const SCENARIO_BOT_NAME: &str = "Scenario";

const ARM_DELAY: Duration = Duration::from_secs(3);

/// 0 when `code` is not a script the room can run.
pub(crate) fn known_code(code: i32) -> i32 {
    match VisualScenario::try_from(code).unwrap_or_default() {
        VisualScenario::PacketLossFinalRest
        | VisualScenario::SinReconstruct
        | VisualScenario::ZigZag
        | VisualScenario::GrabSkew
        | VisualScenario::ReconnectStorm => code,
        _ => 0,
    }
}

#[derive(Debug)]
enum Phase {
    AwaitPointer,
    Delay {
        until: Instant,
    },
    Live {
        started: Instant,
        geom: BoardGeom,
        dropped: bool,
        claimed: bool,
        released: bool,
        storm: Option<StormPlay>,
    },
}

#[derive(Debug)]
pub(crate) struct ScenarioDriver {
    kind: VisualScenario,
    phase: Phase,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct ScenarioSample {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    /// Script clock, milliseconds since the scenario went live.
    pub client_time_ms: u32,
    pub suppress_outbound: bool,
    pub grab: Option<GrabScript>,
    /// Storm scenario: keep the last cursor and do not ingest a new sample.
    pub send_cursor: bool,
    pub link: StormLink,
    /// `move_held` with no hold. The room records `accepted=false`.
    pub stale_held: bool,
}

impl ScenarioDriver {
    pub(crate) fn from_code(code: i32) -> Option<Self> {
        let kind = match VisualScenario::try_from(known_code(code)).unwrap_or_default() {
            VisualScenario::Unspecified => return None,
            kind => kind,
        };
        Some(Self {
            kind,
            phase: Phase::AwaitPointer,
        })
    }

    pub(crate) fn code(&self) -> i32 {
        self.kind as i32
    }

    /// First non-hidden pointer sample from an attached human.
    pub(crate) fn arm(&mut self, now: Instant) {
        if matches!(self.phase, Phase::AwaitPointer) {
            self.phase = Phase::Delay {
                until: now + ARM_DELAY,
            };
        }
    }

    pub(crate) fn begin_due(&self, now: Instant) -> bool {
        match self.phase {
            Phase::Delay { until } => now >= until,
            _ => false,
        }
    }

    pub(crate) fn begin(&mut self, now: Instant, geom: BoardGeom) {
        let storm = (self.kind == VisualScenario::ReconnectStorm).then(StormPlay::new);
        self.phase = Phase::Live {
            started: now,
            geom,
            dropped: false,
            claimed: false,
            released: false,
            storm,
        };
    }

    pub(crate) fn sample(&mut self, now: Instant) -> Option<ScenarioSample> {
        let Phase::Live {
            started,
            geom,
            dropped,
            claimed,
            released,
            storm,
        } = &mut self.phase
        else {
            return None;
        };
        let elapsed_ms = (now.saturating_duration_since(*started).as_secs_f64() * 1000.0) as f32;
        if let Some(storm) = storm {
            let step = storm.step(geom, elapsed_ms)?;
            return Some(ScenarioSample {
                x: step.pose.x,
                y: step.pose.y,
                vx: step.pose.vx,
                vy: step.pose.vy,
                client_time_ms: elapsed_ms.round().max(0.0) as u32,
                suppress_outbound: false,
                grab: step.grab,
                send_cursor: step.send_cursor,
                link: step.link,
                stale_held: step.stale_held,
            });
        }
        let pose = script(self.kind, geom, elapsed_ms);
        let suppress_outbound = pose.drop_once && !*dropped;
        if pose.drop_once {
            *dropped = true;
        }
        let grab = take_grab(pose.grab, claimed, released);
        Some(ScenarioSample {
            x: pose.x,
            y: pose.y,
            vx: pose.vx,
            vy: pose.vy,
            client_time_ms: elapsed_ms.round().max(0.0) as u32,
            suppress_outbound,
            grab,
            send_cursor: true,
            link: StormLink::Stay,
            stale_held: false,
        })
    }

    #[cfg(test)]
    pub(crate) fn expire_delay_for_test(&mut self) {
        if let Phase::Delay { until } = &mut self.phase {
            *until = Instant::now() - Duration::from_millis(1);
        }
    }

    #[cfg(test)]
    pub(crate) fn rewind_live_for_test(&mut self, elapsed: Duration) {
        if let Phase::Live { started, .. } = &mut self.phase {
            *started = Instant::now() - elapsed;
        }
    }
}

/// Claim once, release once. Later samples keep the drag without repeating either.
fn take_grab(
    grab: Option<GrabScript>,
    claimed: &mut bool,
    released: &mut bool,
) -> Option<GrabScript> {
    if *released {
        return None;
    }
    let mut grab = grab?;
    if *claimed {
        grab.claim = false;
    } else if grab.claim {
        *claimed = true;
    }
    if grab.release {
        *released = true;
    }
    Some(grab)
}
