"""Argument parser for the OpenObserve investigation helper."""

from __future__ import annotations

import argparse
import json

from .client import search_sql, stream_time_bounds
from .config import config_from_env
from .cmd_query import cmd_coords, cmd_join, cmd_tick_gaps
from .cmd_release import cmd_release
from .cmd_session import cmd_session
from .cmd_timeline import cmd_timeline

def cmd_pull(args: argparse.Namespace) -> None:
    """Raw SQL → JSON lines (for ad-hoc analysis)."""
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    start = args.start_time or t0
    end = args.end_time or t1
    for row in search_sql(cfg, args.sql, start_time=start, end_time=end, max_rows=args.max_rows):
        print(json.dumps(row, separators=(",", ":")))

def main() -> None:
    parser = argparse.ArgumentParser(description="OpenObserve investigation helper for jigsaw-gg")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_sess = sub.add_parser("session", help="Summary: tabs, tick gaps, coord lag classes")
    p_sess.add_argument("session_id")
    p_sess.add_argument("--mover-tab", default=None)
    p_sess.add_argument("--observer-tab", default=None)
    p_sess.add_argument("--min-gap-ms", type=float, default=500.0)
    p_sess.add_argument("--light", action="store_true", help="Fetch only sync-related ops")
    p_sess.add_argument("--max-rows", type=int, default=50_000)
    p_sess.add_argument(
        "--no-server",
        action="store_true",
        help="Skip jigsaw-gg-server fetch / pipeline join",
    )
    p_sess.add_argument(
        "--wall-s",
        default=None,
        metavar="MIN-MAX",
        help="Filter to wall seconds since session anchor (real browser time), e.g. 18-22",
    )
    p_sess.add_argument(
        "--overlay-s",
        default=None,
        metavar="MIN-MAX",
        help="Mover overlay seconds on tick_ingress envelope (e.g. 10-20); "
        "prints cross-tab wall window + diagnosis",
    )
    p_sess.add_argument(
        "--overlay-tab",
        default=None,
        help="Tab id for --overlay-s envelope filter (default: mover tab)",
    )
    p_sess.add_argument(
        "--stale-wire-ms",
        type=float,
        default=500.0,
        help="Classify stale_wire when lag_wire_ms exceeds this (default 500)",
    )
    p_sess.set_defaults(func=cmd_session)

    p_gap = sub.add_parser("tick-gaps", help="List tick_ingress gaps as JSONL")
    p_gap.add_argument("session_id")
    p_gap.add_argument("--tab", default=None)
    p_gap.add_argument("--min-gap-ms", type=float, default=500.0)
    p_gap.add_argument("--max-rows", type=int, default=50_000)
    p_gap.set_defaults(func=cmd_tick_gaps)

    p_coords = sub.add_parser("coords", help="Mover uplink vs observer wire/paint table")
    p_coords.add_argument("session_id")
    p_coords.add_argument("--mover-tab", default=None)
    p_coords.add_argument("--observer-tab", default=None)
    p_coords.add_argument("--remote-player", default=None)
    p_coords.add_argument("--match-radius", type=float, default=80.0)
    p_coords.add_argument("--format", choices=("tsv", "json"), default="tsv")
    p_coords.add_argument("--max-rows", type=int, default=50_000)
    p_coords.set_defaults(func=cmd_coords)

    p_join = sub.add_parser(
        "join",
        help="TSV/JSON: mover uplink + server + observer wire with wall_s and overlay sess",
    )
    p_join.add_argument("session_id")
    p_join.add_argument("--mover-tab", default=None)
    p_join.add_argument("--observer-tab", default=None)
    p_join.add_argument("--remote-player", default=None)
    p_join.add_argument("--wall-s", default=None, metavar="MIN-MAX")
    p_join.add_argument("--stale-wire-ms", type=float, default=500.0)
    p_join.add_argument("--server-match-ms", type=float, default=300.0)
    p_join.add_argument("--format", choices=("tsv", "json"), default="tsv")
    p_join.add_argument("--max-rows", type=int, default=50_000)
    p_join.set_defaults(func=cmd_join)

    p_timeline = sub.add_parser(
        "timeline",
        help="JSONL merged client+server events sorted by wall _timestamp",
    )
    p_timeline.add_argument("session_id")
    p_timeline.add_argument("--wall-s", default=None, metavar="MIN-MAX")
    p_timeline.add_argument("--no-server", action="store_true")
    p_timeline.add_argument("--max-rows", type=int, default=50_000)
    p_timeline.set_defaults(func=cmd_timeline)

    p_rel = sub.add_parser(
        "release",
        help="Server release ±window: piece_remote, phase edges, pose jumps",
    )
    p_rel.add_argument("session_id")
    p_rel.add_argument("--observer-tab", default=None)
    p_rel.add_argument("--window-ms", type=float, default=800.0)
    p_rel.add_argument(
        "--release-index",
        type=int,
        default=-1,
        help="Which server release (default: last)",
    )
    p_rel.add_argument("--max-rows", type=int, default=20_000)
    p_rel.set_defaults(func=cmd_release)

    p_pull = sub.add_parser("pull", help="Run SQL and emit JSONL")
    p_pull.add_argument("sql")
    p_pull.add_argument("--start-time", type=int, default=None)
    p_pull.add_argument("--end-time", type=int, default=None)
    p_pull.add_argument("--max-rows", type=int, default=10_000)
    p_pull.set_defaults(func=cmd_pull)

    args = parser.parse_args()
    args.func(args)
