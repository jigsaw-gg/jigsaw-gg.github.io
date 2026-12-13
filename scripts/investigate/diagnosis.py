"""Observer health and mover-vs-wire check for one overlay window."""

from __future__ import annotations

from collections import defaultdict
from typing import Sequence

from .clock import (
    _percentile_ms,
    play_ready_wall_s,
    spans_in_ingest_wall_us,
    spans_in_wall_us,
)
from .join import coord_mismatch_report
from .rows import SpanRow, _first_float, _first_str


def print_overlay_diagnosis(
    spans: Sequence[SpanRow],
    *,
    anchor_us: int | None,
    observer_tab: str | None,
    mover_tab: str | None,
    t0: int,
    t1: int,
    wall_hi: float | None,
    anchor_ticks: Sequence[SpanRow],
) -> None:
    if observer_tab and anchor_us is not None:
        print("\n  Diagnosis (observer vs mover overlay band):")
        obs_ready, _ = play_ready_wall_s(spans, observer_tab, anchor_us)
        obs_wall = spans_in_wall_us(spans, observer_tab, t0, t1)
        obs_ingress = [
            s for s in obs_wall if s.operation == "game_relay_tick_ingress"
        ]
        if obs_ready is None:
            print("    OBSERVER_NOT_IN_PLAY — no play stream spans for observer tab.")
        elif wall_hi is not None and obs_ready * 1000 > wall_hi:
            print(
                "    OBSERVER_LATE_JOIN — play stream starts after mover overlay "
                f"wall window (join wall_s≈{obs_ready:.2f})."
            )
        elif len(obs_ingress) == 0:
            obs_ingest = [
                s
                for s in spans_in_ingest_wall_us(spans, observer_tab, t0, t1)
                if s.operation == "game_relay_tick_ingress"
            ]
            if obs_ingest:
                lags = [s.export_lag_us for s in obs_ingest if s.export_lag_us]
                lag_note = ""
                if lags:
                    lag_note = (
                        f" export_lag_ms p50={_percentile_ms(lags, 0.5):.0f} "
                        f"max={max(lags) / 1000:.0f}."
                    )
                print(
                    "    OBSERVER_EXPORT_BACKLOG — tick_ingress exist by ingest "
                    f"`_timestamp` ({len(obs_ingest)}) but not by event "
                    f"`start_time` in this wall window;"
                    " spans were created earlier and exported later (background tab "
                    f"OTEL batching / delayed flush).{lag_note}"
                )
            else:
                before = max(
                    (
                        s.ts
                        for s in spans
                        if s.tab_id == observer_tab
                        and s.operation == "game_relay_tick_ingress"
                        and s.ts < t0
                    ),
                    default=None,
                )
                after = min(
                    (
                        s.ts
                        for s in spans
                        if s.tab_id == observer_tab
                        and s.operation == "game_relay_tick_ingress"
                        and s.ts > t1
                    ),
                    default=None,
                )
                gap_before_ms = (t0 - before) / 1000 if before else None
                gap_after_ms = (after - t1) / 1000 if after else None
                print(
                    "    OBSERVER_TICK_STARVATION — in play but zero tick_ingress in "
                    "mover overlay wall window by event time (background tab / JS not "
                    "processing world stream; not explained by export delay alone)."
                )
                if gap_before_ms is not None:
                    print(f"      last tick before window: {gap_before_ms:,.0f} ms prior")
                if gap_after_ms is not None:
                    print(f"      first tick after window: {gap_after_ms:,.0f} ms later")
        else:
            lag = [
                s
                for s in obs_wall
                if s.operation == "game_relay_observer_lag"
            ]
            if lag:
                ms_apply = [
                    _first_float(s.raw, "mssincewireapply") for s in lag
                ]
                ms_apply = [x for x in ms_apply if x is not None]
                wire_stale = [
                    _first_float(s.raw, "wirecursorstalems") for s in lag
                ]
                wire_stale = [x for x in wire_stale if x is not None]
                gaps_px = [
                    _first_float(s.raw, "wirepaintgappx") for s in lag
                ]
                gaps_px = [x for x in gaps_px if x is not None]
                print(
                    f"    OBSERVER_ACTIVE — {len(obs_ingress)} tick_ingress, "
                    f"{len(lag)} observer_lag in window."
                )
                by_kind: dict[str, int] = defaultdict(int)
                for s in lag:
                    by_kind[_first_str(s.raw, "kind") or "unknown"] += 1
                if by_kind:
                    parts = ", ".join(
                        f"{k}={c}" for k, c in sorted(by_kind.items())
                    )
                    print(f"      observer_lag kinds: {parts}")
                if ms_apply:
                    ms_apply.sort()
                    print(
                        f"      ms_since_wire_apply p50={ms_apply[len(ms_apply)//2]:.0f} "
                        f"max={max(ms_apply):.0f}"
                    )
                if gaps_px:
                    print(
                        f"      wire_paint_gap_px max={max(gaps_px):.1f} "
                        "(observer paint vs wire only — not mover)"
                    )
                if wire_stale:
                    wire_stale.sort()
                    print(
                        f"      wire_cursor_stale_ms p50={wire_stale[len(wire_stale)//2]:.0f} "
                        f"max={max(wire_stale):.0f}"
                    )
            else:
                print(
                    f"    OBSERVER_TICKS_ONLY — {len(obs_ingress)} tick_ingress but "
                    "no observer_lag (need presentation category; unfocused tabs may "
                    "only emit cursor_at_tick on tick_ingress — rebuild if missing)."
                )

    if mover_tab and observer_tab and anchor_ticks:
        uplink_w = [
            s
            for s in spans_in_wall_us(spans, mover_tab, t0, t1)
            if s.operation in ("cursor_local", "game_relay_cursor_uplink")
        ]
        wire_w = [
            s
            for s in spans_in_wall_us(spans, observer_tab, t0, t1)
            if s.operation == "game_relay_wire_cursor"
        ]
        remote = next(
            (s.player_id for s in spans if s.tab_id == mover_tab and s.player_id),
            "",
        )
        if uplink_w and wire_w:
            mm = coord_mismatch_report(
                uplink_w, wire_w, [], remote_player_id=remote
            )
            dist = [m["dist_wire_px"] for m in mm if m["dist_wire_px"] is not None]
            lag = [m["lag_wire_ms"] for m in mm if m["lag_wire_ms"] is not None]
            print("\n  Mover live vs observer wire (overlay wall window):")
            print(f"    samples: {len(mm)}")
            if dist:
                dist.sort()
                print(
                    f"    position error px p50={dist[len(dist)//2]:.1f} "
                    f"max={max(dist):.1f}"
                )
            if lag:
                lag.sort()
                print(
                    f"    wire span age ms p50={lag[len(lag)//2]:.0f} "
                    f"max={max(lag):.0f}"
                )
