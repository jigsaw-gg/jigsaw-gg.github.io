"""Merged client and server timeline for one session."""

from __future__ import annotations

import argparse
import json
from typing import Any

from .client import fetch_server_rows, fetch_session_rows, stream_time_bounds
from .clock import format_wall_local, parse_wall_range, wall_anchor_us, wall_ms_from_anchor
from .config import OP_ROLE, SERVER_JOIN_OPS, SESSION_ANCHOR_OPS, config_from_env
from .rows import row_to_server, row_to_span

def cmd_timeline(args: argparse.Namespace) -> None:
    """Merged wall timeline: client + server spans for one session."""
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    client_ops = list(OP_ROLE.keys()) + list(SESSION_ANCHOR_OPS)
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=client_ops,
        max_rows=args.max_rows,
    )
    srv = [] if args.no_server else fetch_server_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=list(SERVER_JOIN_OPS),
        max_rows=args.max_rows,
    )
    anchor_us = wall_anchor_us(rows)
    events: list[tuple[int, str, dict[str, Any]]] = []
    for r in rows:
        s = row_to_span(r)
        if s.operation.startswith("game_session_clock"):
            continue
        events.append(
            (
                s.ts,
                "client",
                {
                    "wall_ms": wall_ms_from_anchor(s.ts, anchor_us),
                    "wall_s": (
                        None
                        if anchor_us is None
                        else round((s.ts - anchor_us) / 1_000_000, 3)
                    ),
                    "wall_local": format_wall_local(s.ts),
                    "overlay_sess_ms": s.session_elapsed_ms,
                    "op": s.operation,
                    "tab": s.tab_id,
                    "x": s.x,
                    "y": s.y,
                },
            )
        )
    for r in srv:
        s = row_to_server(r)
        events.append(
            (
                s.ts,
                "server",
                {
                    "wall_ms": wall_ms_from_anchor(s.ts, anchor_us),
                    "wall_s": (
                        None
                        if anchor_us is None
                        else round((s.ts - anchor_us) / 1_000_000, 3)
                    ),
                    "wall_local": format_wall_local(s.ts),
                    "overlay_sess_ms": s.session_elapsed_ms,
                    "op": s.operation,
                    "tab": "",
                    "player": s.player_id,
                    "accepted": s.accepted,
                },
            )
        )
    events.sort(key=lambda e: e[0])
    wall_ms_range = parse_wall_range(args.wall_s)
    if wall_ms_range is not None:
        lo, hi = wall_ms_range
        events = [
            e
            for e in events
            if e[2].get("wall_ms") is not None and lo <= e[2]["wall_ms"] <= hi
        ]
    print(
        f"# timeline session={args.session_id} anchor={format_wall_local(anchor_us) if anchor_us else '?'}\n"
    )
    for _, side, payload in events:
        print(json.dumps({"side": side, **payload}, separators=(",", ":")))
