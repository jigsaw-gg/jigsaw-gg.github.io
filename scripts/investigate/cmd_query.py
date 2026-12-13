"""Tabular extracts: tick gaps, coords, and pipeline join."""

from __future__ import annotations

import argparse
import json

from .client import fetch_server_rows, fetch_session_rows, stream_time_bounds
from .clock import parse_wall_range, wall_anchor_us
from .config import SERVER_JOIN_OPS, SESSION_ANCHOR_OPS, config_from_env
from .gaps import find_tick_gaps, guess_tab_roles
from .join import coord_mismatch_report, pipeline_join_report
from .rows import row_to_server, row_to_span

def cmd_tick_gaps(args: argparse.Namespace) -> None:
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=["game_relay_tick_ingress"],
        tab_id=args.tab,
        max_rows=args.max_rows,
    )
    spans = [row_to_span(r) for r in rows]
    gaps = find_tick_gaps(spans, min_gap_ms=args.min_gap_ms)
    print(f"# tick gaps session={args.session_id} tab={args.tab or 'all'}\n")
    for g in gaps:
        print(
            json.dumps(
                {
                    "tab_id": g.tab_id,
                    "gap_ms": round(g.gap_ms, 1),
                    "prev_ts": g.prev_ts,
                    "next_ts": g.next_ts,
                    "prev_tick_id": g.prev_tick_id,
                    "next_tick_id": g.next_tick_id,
                    "prev_sess_ms": g.prev_sess_ms,
                    "next_sess_ms": g.next_sess_ms,
                }
            )
        )


def cmd_coords(args: argparse.Namespace) -> None:
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    ops = [
        "cursor_local",
        "game_relay_cursor_uplink",
        "game_relay_held_uplink",
        "game_relay_wire_cursor",
        "cursor_remote",
        "game_relay_observer_lag",
    ]
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=ops,
        max_rows=args.max_rows,
    )
    spans = [row_to_span(r) for r in rows]
    mover_tab = args.mover_tab
    observer_tab = args.observer_tab
    if not mover_tab or not observer_tab:
        mover_tab, observer_tab, _ = guess_tab_roles(spans)
    remote = args.remote_player or ""
    if not remote:
        for s in spans:
            if s.tab_id == mover_tab and s.player_id:
                remote = s.player_id
                break

    uplink = [s for s in spans if s.tab_id == mover_tab and s.operation == "game_relay_cursor_uplink"]
    wire = [
        s
        for s in spans
        if s.tab_id == observer_tab and s.operation == "game_relay_wire_cursor"
    ]
    paint = [s for s in spans if s.tab_id == observer_tab and s.operation == "cursor_remote"]
    report = coord_mismatch_report(
        uplink, wire, paint, remote_player_id=remote, match_radius_px=args.match_radius
    )
    if args.format == "json":
        print(json.dumps(report, indent=2))
        return
    # tsv
    cols = [
        "uplink_ts",
        "uplink_sess_ms",
        "mover_x",
        "mover_y",
        "lag_wire_ms",
        "wire_x",
        "wire_y",
        "lag_paint_ms",
        "dist_wire_px",
        "class",
    ]
    print("\t".join(cols))
    for r in report:
        print("\t".join(str(r.get(c, "")) for c in cols))


def cmd_join(args: argparse.Namespace) -> None:
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    client_ops = [
        "game_relay_cursor_uplink",
        "game_relay_held_uplink",
        "game_relay_wire_cursor",
        *SESSION_ANCHOR_OPS,
    ]
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=client_ops,
        max_rows=args.max_rows,
    )
    srv = fetch_server_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=list(SERVER_JOIN_OPS),
        max_rows=args.max_rows,
    )
    spans = [row_to_span(r) for r in rows]
    anchor_us = wall_anchor_us(rows)
    mover_tab, observer_tab, players = guess_tab_roles(spans)
    if args.mover_tab:
        mover_tab = args.mover_tab
    if args.observer_tab:
        observer_tab = args.observer_tab
    remote = args.remote_player or players.get(mover_tab or "", "") or ""
    uplink = [
        s
        for s in spans
        if s.tab_id == mover_tab and s.operation == "game_relay_cursor_uplink"
    ]
    wire = [
        s
        for s in spans
        if s.tab_id == observer_tab and s.operation == "game_relay_wire_cursor"
    ]
    joined = pipeline_join_report(
        uplink,
        [row_to_server(r) for r in srv],
        wire,
        player_id=remote,
        anchor_us=anchor_us,
        stale_wire_ms=args.stale_wire_ms,
        server_match_ms=args.server_match_ms,
    )
    wall_ms_range = parse_wall_range(args.wall_s)
    if wall_ms_range is not None:
        lo, hi = wall_ms_range
        joined = [
            j
            for j in joined
            if j.get("wall_s") is not None and lo <= j["wall_s"] * 1000 <= hi
        ]
    if args.format == "json":
        print(json.dumps(joined, indent=2))
        return
    cols = [
        "wall_s",
        "wall_local",
        "overlay_sess_ms",
        "server_sess_ms",
        "server_op",
        "lag_uplink_to_server_ms",
        "lag_wire_ms",
        "mover_x",
        "mover_y",
        "wire_x",
        "wire_y",
        "dist_wire_px",
        "class",
    ]
    print("\t".join(cols))
    for r in joined:
        print("\t".join(str(r.get(c, "")) for c in cols))
