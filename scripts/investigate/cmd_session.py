"""`session` subcommand: pull spans and print the session report."""

from __future__ import annotations

import argparse
from collections import defaultdict
from typing import Any

from .client import fetch_server_rows, fetch_session_rows, stream_time_bounds
from .clock import parse_overlay_range, parse_wall_range
from .config import (
    LIGHT_FETCH_EXTRA_OPS,
    OP_ROLE,
    SERVER_JOIN_OPS,
    SESSION_ANCHOR_OPS,
    config_from_env,
)
from .session import print_session_report

def cmd_session(args: argparse.Namespace) -> None:
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    ops = None
    if args.light:
        ops = list(
            dict.fromkeys(
                list(OP_ROLE.keys())
                + list(SESSION_ANCHOR_OPS)
                + list(LIGHT_FETCH_EXTRA_OPS)
            )
        )
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=ops,
        max_rows=args.max_rows,
    )
    if not rows:
        raise SystemExit(f"No spans for session {args.session_id}")
    wall_ms_range = parse_wall_range(args.wall_s)
    overlay_ms_range = parse_overlay_range(args.overlay_s)

    print(f"# Session {args.session_id}  ({len(rows)} client spans pulled)\n")
    srv: list[dict[str, Any]] | None = None
    if not args.no_server:
        srv = fetch_server_rows(
            cfg,
            args.session_id,
            start_time=t0,
            end_time=t1,
            operations=SERVER_JOIN_OPS if args.light else None,
            max_rows=args.max_rows,
        )
        if srv:
            srv_ops: dict[str, int] = defaultdict(int)
            for r in srv:
                srv_ops[str(r.get("operation_name") or "")] += 1
            print("## Server spans (jigsaw-gg-server)")
            for op, c in sorted(srv_ops.items(), key=lambda x: (-x[1], x[0])):
                print(f"  {c:5d}  {op}")
            print()
        else:
            print("## Server spans (jigsaw-gg-server)")
            print("  (none in OpenObserve for this session id)")
            print(
                "  Common causes: server not exporting (restart after build); "
                "OTEL_EXPORTER_OTLP_HTTP_ENDPOINT unset; "
                "server OTEL_ENABLED_FOR=all was previously ignored (fixed — use "
                "bootstrap;networking;piece-logic;input or all).\n"
            )
    print_session_report(
        args.session_id,
        rows,
        mover_tab=args.mover_tab,
        observer_tab=args.observer_tab,
        min_gap_ms=args.min_gap_ms,
        server_rows=srv,
        wall_ms_range=wall_ms_range,
        overlay_ms_range=overlay_ms_range,
        overlay_tab=args.overlay_tab,
        stale_wire_ms=args.stale_wire_ms,
    )
