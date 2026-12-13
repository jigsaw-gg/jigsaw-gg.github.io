"""Align mover uplink samples with server spans and observer wire."""

from __future__ import annotations

import math
from typing import Any, Sequence

from .clock import format_wall_local, wall_ms_from_anchor
from .rows import ServerRow, SpanRow

def nearest_before(
    series: Sequence[SpanRow], ts: int, *, max_age_us: int | None = None
) -> SpanRow | None:
    best: SpanRow | None = None
    for s in series:
        if s.ts > ts:
            break
        if max_age_us is not None and ts - s.ts > max_age_us:
            continue
        best = s
    return best


def nearest_server(
    servers: Sequence[ServerRow],
    ts: int,
    player_id: str,
    *,
    max_delta_us: int = 300_000,
    operations: Sequence[str] | None = None,
) -> ServerRow | None:
    best: ServerRow | None = None
    best_d = max_delta_us + 1
    for s in servers:
        if player_id and s.player_id != player_id:
            continue
        if operations and s.operation not in operations:
            continue
        d = abs(s.ts - ts)
        if d < best_d:
            best_d = d
            best = s
    if best is None or best_d > max_delta_us:
        return None
    return best


def pipeline_join_report(
    uplinks: Sequence[SpanRow],
    servers: Sequence[ServerRow],
    observer_wire: Sequence[SpanRow],
    *,
    player_id: str,
    anchor_us: int | None,
    stale_wire_ms: float = 500.0,
    server_match_ms: float = 300.0,
) -> list[dict[str, Any]]:
    """Mover client → server input → observer wire, with wall + overlay clocks."""
    max_delta_us = int(server_match_ms * 1000)
    wire = sorted(observer_wire, key=lambda s: s.ts)
    out: list[dict[str, Any]] = []
    for uplink in sorted(uplinks, key=lambda s: s.ts):
        pos = uplink.pos()
        if pos is None:
            continue
        srv = nearest_server(
            servers,
            uplink.ts,
            player_id,
            max_delta_us=max_delta_us,
            operations=("client_envelope", "move_held"),
        )
        w = nearest_before(wire, uplink.ts)
        wall_ms = wall_ms_from_anchor(uplink.ts, anchor_us)
        lag_srv_ms = None if srv is None else (uplink.ts - srv.ts) / 1000.0
        lag_wire_ms = None if w is None else (uplink.ts - w.ts) / 1000.0
        wire_pos = w.pos() if w else None
        dist_wire = (
            math.hypot(pos[0] - wire_pos[0], pos[1] - wire_pos[1])
            if wire_pos
            else None
        )
        if lag_wire_ms is not None and lag_wire_ms > stale_wire_ms:
            klass = "stale_wire"
        elif dist_wire is not None and dist_wire > 80:
            klass = "position_mismatch"
        elif lag_wire_ms is not None and lag_wire_ms <= 150:
            klass = "aligned"
        else:
            klass = "unknown"
        out.append(
            {
                "wall_s": None if wall_ms is None else round(wall_ms / 1000.0, 3),
                "wall_local": format_wall_local(uplink.ts),
                "overlay_sess_ms": uplink.session_elapsed_ms,
                "server_sess_ms": None if srv is None else srv.session_elapsed_ms,
                "server_op": None if srv is None else srv.operation,
                "server_accepted": None if srv is None else srv.accepted,
                "lag_uplink_to_server_ms": lag_srv_ms,
                "lag_wire_ms": lag_wire_ms,
                "mover_x": pos[0],
                "mover_y": pos[1],
                "wire_x": wire_pos[0] if wire_pos else None,
                "wire_y": wire_pos[1] if wire_pos else None,
                "dist_wire_px": dist_wire,
                "class": klass,
            }
        )
    return out


def coord_mismatch_report(
    mover_uplink: Sequence[SpanRow],
    observer_wire: Sequence[SpanRow],
    observer_paint: Sequence[SpanRow],
    *,
    remote_player_id: str,
    match_radius_px: float = 80.0,
) -> list[dict[str, Any]]:
    """For each mover uplink, find last observer wire before it and quantify lag."""
    wire = [s for s in observer_wire if not remote_player_id or s.remote_player_id == remote_player_id]
    paint = [
        s for s in observer_paint if not remote_player_id or s.remote_player_id == remote_player_id
    ]
    wire.sort(key=lambda s: s.ts)
    paint.sort(key=lambda s: s.ts)
    out: list[dict[str, Any]] = []
    uplink_sorted = sorted(mover_uplink, key=lambda s: s.ts)
    for uplink in uplink_sorted:
        pos = uplink.pos()
        if pos is None:
            continue
        w = nearest_before(wire, uplink.ts)
        p = nearest_before(paint, uplink.ts)
        lag_wire_ms = None if w is None else (uplink.ts - w.ts) / 1000.0
        lag_paint_ms = None if p is None else (uplink.ts - p.ts) / 1000.0
        wire_pos = w.pos() if w else None
        paint_pos = p.pos() if p else None
        dist_wire = (
            math.hypot(pos[0] - wire_pos[0], pos[1] - wire_pos[1])
            if wire_pos
            else None
        )
        dist_paint = (
            math.hypot(pos[0] - paint_pos[0], pos[1] - paint_pos[1])
            if paint_pos
            else None
        )
        classification = "unknown"
        if lag_wire_ms is not None and lag_wire_ms > 500:
            classification = "stale_wire"
        elif dist_wire is not None and dist_wire > match_radius_px:
            classification = "position_mismatch"
        elif lag_wire_ms is not None and lag_wire_ms <= 150:
            classification = "aligned"
        out.append(
            {
                "uplink_ts": uplink.ts,
                "uplink_sess_ms": uplink.session_elapsed_ms,
                "mover_x": pos[0],
                "mover_y": pos[1],
                "lag_wire_ms": lag_wire_ms,
                "lag_paint_ms": lag_paint_ms,
                "wire_x": wire_pos[0] if wire_pos else None,
                "wire_y": wire_pos[1] if wire_pos else None,
                "paint_x": paint_pos[0] if paint_pos else None,
                "paint_y": paint_pos[1] if paint_pos else None,
                "dist_wire_px": dist_wire,
                "dist_paint_px": dist_paint,
                "class": classification,
            }
        )
    return out
