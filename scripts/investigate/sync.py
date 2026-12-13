"""Tick gaps, pointer-vs-wire, and pipeline join in the session report."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Sequence

from .clock import wall_ms_from_anchor
from .gaps import find_tick_gaps
from .join import coord_mismatch_report, pipeline_join_report
from .rows import ServerRow, SpanRow, row_to_server


def print_session_sync(
    spans: Sequence[SpanRow],
    *,
    mover_tab: str | None,
    observer_tab: str | None,
    min_gap_ms: float,
    anchor_us: int | None,
    server_rows: list[dict[str, Any]] | None,
    wall_ms_range: tuple[float, float] | None,
    stale_wire_ms: float,
) -> None:
    print(f"\n## Tick ingress gaps (>{min_gap_ms:.0f} ms)")
    print("  (gaps use event wall time: OTLP start_time when present, else _timestamp)")
    gaps = find_tick_gaps(spans, min_gap_ms=min_gap_ms)
    for g in gaps[:15]:
        role = "mover" if g.tab_id == mover_tab else "observer" if g.tab_id == observer_tab else "other"
        print(
            f"  [{role}] gap {g.gap_ms:,.0f} ms  "
            f"ticks {g.prev_tick_id}→{g.next_tick_id}  "
            f"env sess {g.prev_sess_ms}→{g.next_sess_ms} ms"
        )
    if not gaps:
        print("  (none)")

    mover_player = next((s.player_id for s in spans if s.tab_id == mover_tab and s.player_id), "")
    remote = mover_player
    uplink = [
        s
        for s in spans
        if s.tab_id == mover_tab and s.operation in ("game_relay_cursor_uplink", "cursor_local")
    ]
    wire = [
        s
        for s in spans
        if s.tab_id == observer_tab
        and s.operation == "game_relay_wire_cursor"
        and (not remote or s.remote_player_id == remote)
    ]
    paint = [
        s
        for s in spans
        if s.tab_id == observer_tab
        and s.operation in ("cursor_remote", "game_relay_observer_lag")
        and (not remote or s.remote_player_id == remote)
    ]
    servers: list[ServerRow] = []
    if server_rows:
        servers = [row_to_server(r) for r in server_rows]

    if uplink:
        print("\n## Mover live pointer vs observer wire")
        print(
            "  Compares mover `cursor_local` / `game_relay_cursor_uplink` to observer "
            "`game_relay_wire_cursor` (authoritative pose on observer ticks). "
            "Not painted cursor on observer."
        )
        mismatches = coord_mismatch_report(uplink, wire, paint, remote_player_id=remote)
        by_class: dict[str, int] = defaultdict(int)
        lag_wire: list[float] = []
        for m in mismatches:
            by_class[m["class"]] += 1
            if m["lag_wire_ms"] is not None:
                lag_wire.append(m["lag_wire_ms"])
        print(f"  uplink samples: {len(mismatches)}")
        for cls, c in sorted(by_class.items(), key=lambda x: -x[1]):
            print(f"    {cls}: {c}")
        dist_wire = [
            m["dist_wire_px"] for m in mismatches if m["dist_wire_px"] is not None
        ]
        if dist_wire:
            dist_wire.sort()
            print(
                f"  mover vs wire position error px: "
                f"p50={dist_wire[len(dist_wire)//2]:.1f} "
                f"p95={dist_wire[int(len(dist_wire)*0.95)]:.1f} "
                f"max={max(dist_wire):.1f}"
            )
        if lag_wire:
            lag_wire.sort()
            print(
                f"  wire span age ms (mover event - last wire_cursor OTLP time): "
                f"p50={lag_wire[len(lag_wire)//2]:.0f} "
                f"p95={lag_wire[int(len(lag_wire)*0.95)]:.0f} "
                f"max={max(lag_wire):.0f}"
            )
        stale = [m for m in mismatches if m["class"] == "stale_wire"][:5]
        if stale:
            print("  worst stale_wire samples (up to 5):")
            for m in sorted(stale, key=lambda x: -(x["lag_wire_ms"] or 0))[:5]:
                w_s = wall_ms_from_anchor(int(m["uplink_ts"]), anchor_us)
                w_part = f" wall_s={w_s/1000:.2f}" if w_s is not None else ""
                print(
                    f"    lag_wire={m['lag_wire_ms']:.0f}ms{w_part}  "
                    f"mover=({m['mover_x']:.1f},{m['mover_y']:.1f})  "
                    f"wire=({m['wire_x']},{m['wire_y']})"
                )

    if uplink and servers:
        print("\n## Pipeline join (mover uplink → server → observer wire)")
        joined = pipeline_join_report(
            [s for s in uplink if s.operation == "game_relay_cursor_uplink"],
            servers,
            wire,
            player_id=remote,
            anchor_us=anchor_us,
            stale_wire_ms=stale_wire_ms,
        )
        if wall_ms_range is not None:
            lo, hi = wall_ms_range
            joined = [
                j
                for j in joined
                if j.get("wall_s") is not None and lo <= j["wall_s"] * 1000 <= hi
            ]
        for row in joined[:12]:
            print(
                f"  wall_s={row.get('wall_s')}  overlay={row.get('overlay_sess_ms')}  "
                f"server={row.get('server_sess_ms')} ({row.get('server_op')})  "
                f"lag_srv={row.get('lag_uplink_to_server_ms')}ms  lag_wire={row.get('lag_wire_ms')}ms  "
                f"class={row.get('class')}"
            )
    elif server_rows is not None and not server_rows:
        print("\n## Pipeline join")
        print("  (no jigsaw-gg-server spans for this game_id — start server with same OTEL .env)")
