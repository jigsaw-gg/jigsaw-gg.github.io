"""Correlate a server release with observer presentation spans."""

from __future__ import annotations

import argparse
import math
from collections import defaultdict
from typing import Any

from .client import fetch_server_rows, fetch_session_rows, stream_time_bounds
from .clock import wall_anchor_us
from .config import SESSION_ANCHOR_OPS, config_from_env
from .gaps import guess_tab_roles
from .rows import _first_float, row_to_server, row_to_span, span_event_time_us

def cmd_release(args: argparse.Namespace) -> None:
    """Correlate server release with observer piece.remote / phase / jump spans."""
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    srv = fetch_server_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=["release", "claim"],
        max_rows=args.max_rows,
    )
    releases = [row_to_server(r) for r in srv if str(r.get("operation_name") or "") == "release"]
    if not releases:
        print(f"# No server release span for session {args.session_id}")
        return
    release = releases[-1] if args.release_index < 0 else releases[min(args.release_index, len(releases) - 1)]
    window_us = int(args.window_ms * 1000)
    win_start = max(t0, release.ts - window_us)
    win_end = min(t1, release.ts + window_us)

    client_ops = [
        "piece_remote",
        "game_presentation_phase",
        "game_presentation_piece_pose_jump",
        "game_presentation_release_tick",
        "game_relay_observer_lag",
    ]
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=win_start,
        end_time=win_end,
        operations=client_ops,
        tab_id=args.observer_tab,
        max_rows=args.max_rows,
    )
    anchor_rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=list(SESSION_ANCHOR_OPS),
        max_rows=500,
    )
    anchor_us = wall_anchor_us(anchor_rows)
    wall_s = (
        round((release.ts - anchor_us) / 1_000_000, 3) if anchor_us is not None else None
    )

    print(f"# release session={args.session_id}")
    print(
        f"# server_release_ts={release.ts} player={release.player_id} "
        f"wall_s={wall_s} window_ms=±{args.window_ms}"
    )
    if args.observer_tab:
        print(f"# observer_tab={args.observer_tab}")
    else:
        spans = [row_to_span(r) for r in rows]
        _, observer_tab, _ = guess_tab_roles(
            [row_to_span(r) for r in fetch_session_rows(cfg, args.session_id, start_time=t0, end_time=t1, max_rows=5000)]
        )
        print(f"# observer_tab (guessed)={observer_tab}")
        if observer_tab and not args.observer_tab:
            rows = fetch_session_rows(
                cfg,
                args.session_id,
                start_time=win_start,
                end_time=win_end,
                operations=client_ops,
                tab_id=observer_tab,
                max_rows=args.max_rows,
            )

    by_op: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        by_op[str(row.get("operation_name") or "")].append(row)

    print(f"\n## Span counts in window")
    for op in client_ops:
        print(f"  {len(by_op.get(op, []))}\t{op}")

    phases = sorted(by_op.get("game_presentation_phase", []), key=span_event_time_us)
    if phases:
        print("\n## game_presentation_phase")
        print("wall_ms\tphase\tgap_px\tpiece\tremote_player")
        for row in phases:
            ts = span_event_time_us(row)
            rel_ms = (ts - release.ts) / 1000.0
            phase = row.get("phase") or row.get("presentationphase") or "?"
            gap = _first_float(row, "gappx", "gapPx")
            piece = row.get("pieceid") or ""
            rp = row.get("remoteplayerid") or ""
            print(f"{rel_ms:+.1f}\t{phase}\t{gap}\t{piece}\t{rp}")

    jumps = sorted(by_op.get("game_presentation_piece_pose_jump", []), key=span_event_time_us)
    if jumps:
        print("\n## game_presentation_piece_pose_jump")
        print("wall_ms\tjump_px\tphase\tprev_phase\tpiece")
        for row in jumps:
            ts = span_event_time_us(row)
            rel_ms = (ts - release.ts) / 1000.0
            jump = _first_float(row, "jumppx", "jumpPx")
            phase = row.get("presentationphase") or row.get("presentationPhase") or ""
            prev = row.get("prevpresentationphase") or row.get("prevPresentationPhase") or ""
            piece = row.get("pieceid") or ""
            print(f"{rel_ms:+.1f}\t{jump}\t{phase}\t{prev}\t{piece}")

    pieces = sorted(by_op.get("piece_remote", []), key=span_event_time_us)
    if pieces:
        print("\n## piece_remote (ordered)")
        print("wall_ms\tx\ty\trest_x\trest_y\tgap_px\tphase\tpiece")
        prev_by_piece: dict[str, tuple[float, float]] = {}
        max_jump = 0.0
        max_jump_piece = ""
        for row in pieces:
            ts = span_event_time_us(row)
            rel_ms = (ts - release.ts) / 1000.0
            x = _first_float(row, "x")
            y = _first_float(row, "y")
            rx = _first_float(row, "restx", "restX")
            ry = _first_float(row, "resty", "restY")
            gap = _first_float(row, "gappx", "gapPx")
            phase = row.get("presentationphase") or row.get("presentationPhase") or ""
            piece = str(row.get("pieceid") or "")
            print(f"{rel_ms:+.1f}\t{x}\t{y}\t{rx}\t{ry}\t{gap}\t{phase}\t{piece}")
            if piece and x is not None and y is not None:
                prev = prev_by_piece.get(piece)
                if prev is not None:
                    j = math.hypot(x - prev[0], y - prev[1])
                    if j > max_jump:
                        max_jump = j
                        max_jump_piece = piece
                prev_by_piece[piece] = (x, y)
        print(f"\n## max consecutive piece_remote step: {max_jump:.2f}px piece={max_jump_piece}")
    else:
        print(
            "\n## No piece_remote in window — enable presentation in OTEL_ENABLED_FOR "
            "on the tab that watches the remote drag."
        )
