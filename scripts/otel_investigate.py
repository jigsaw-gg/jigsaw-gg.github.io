#!/usr/bin/env python3
"""
Pull jigsaw-gg client/server spans from local OpenObserve and analyze sync issues.

Uses repo-root .env (OTEL_EXPORTER_OTLP_HTTP_ENDPOINT + OTLP basic auth vars).

OpenObserve SQL: dotted OTLP attributes use underscores (`my.field` → `my_field`).
See dev/otel-attrs.md. This script uses SQL column names in queries only.

Examples:
  ./scripts/otel_investigate.py session BKVZDT9NF0T74RA8438QX1KNT7
  ./scripts/otel_investigate.py session BKVZ... --mover-tab J8QM... --observer-tab R9BM...
  ./scripts/otel_investigate.py coords BKVZ... --mover-tab J8QM... --observer-tab R9BM...
  ./scripts/otel_investigate.py tick-gaps BKVZ... --tab R9BM... --min-gap-ms 500
  ./scripts/otel_investigate.py join BKVZ... --wall-s 18-22
  ./scripts/otel_investigate.py timeline BKVZ... --wall-s 18-22
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Iterator, Sequence

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_STREAM = "default"

def otel_sql_col(otlp_attr: str) -> str:
    """Map OTLP attribute name to OpenObserve SQL column (dots → underscores)."""

    return otlp_attr.replace(".", "_")


# SQL column names (not OTLP dotted keys).
SESSION_ID_SQL = otel_sql_col("jigsaw.session.id")
LEGACY_SESSION_ID_SQL = "game_id"
PLAYER_ID_SQL = otel_sql_col("jigsaw.player.id")
LEGACY_PLAYER_ID_SQL = "player_id"
TAB_ID_SQL = otel_sql_col("jigsaw.tab.id")
SESSION_ELAPSED_MS_SQL = otel_sql_col("jigsaw.session.elapsed_ms")

# Client span operation_name → investigation role

SERVER_JOIN_OPS = (
    "client_envelope",
    "move_held",
    "claim",
    "release",
    "merge",
)

SESSION_ANCHOR_OPS = (
    "game.session.live",
    "game.world.ready",
    "game.play.connect",
)

OP_ROLE: dict[str, str] = {
    "cursor.local": "mover_local",
    "game.relay.cursor_uplink": "mover_uplink",
    "game.relay.held_uplink": "mover_held_uplink",
    "game.relay.wire_cursor": "observer_wire",
    "game.relay.tick_ingress": "observer_tick",
    "cursor.remote": "observer_paint",
    "game.relay.observer_lag": "observer_lag",
    "game.session.clock_regressed": "clock",
    "game.session.clock_catch_up": "clock",
    "game.tick.stale": "tick_reject",
    "game.wire.cursor_tick_rejected": "wire_reject",
}


@dataclass(frozen=True)
class OoConfig:
    base_url: str  # e.g. http://127.0.0.1:15080/api/default
    username: str
    password: str
    stream: str = DEFAULT_STREAM

    @property
    def auth_header(self) -> str:
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode(
            "ascii"
        )
        return f"Basic {token}"


@dataclass
class SpanRow:
    ts: int
    operation: str
    tab_id: str
    player_id: str
    session_elapsed_ms: int | None
    x: float | None
    y: float | None
    wire_x: float | None
    wire_y: float | None
    remote_player_id: str
    raw: dict[str, Any] = field(repr=False)

    @property
    def role(self) -> str:
        return OP_ROLE.get(self.operation, "other")

    def pos(self) -> tuple[float, float] | None:
        if self.x is not None and self.y is not None:
            return (self.x, self.y)
        if self.wire_x is not None and self.wire_y is not None:
            return (self.wire_x, self.wire_y)
        return None


@dataclass
class ServerRow:
    """jigsaw-gg-server span (game_id == play session id)."""

    ts: int
    operation: str
    player_id: str
    session_elapsed_ms: int | None
    accepted: bool | None
    raw: dict[str, Any] = field(repr=False)


def wall_anchor_us(rows: Iterable[dict[str, Any]]) -> int | None:
    """Earliest client anchor span — wall timeline zero (local real time, not overlay clock)."""
    found: list[int] = []
    for row in rows:
        op = str(row.get("operation_name") or "")
        if op not in SESSION_ANCHOR_OPS:
            continue
        ts = row.get("_timestamp")
        if ts is not None:
            found.append(int(ts))
    if found:
        return min(found)
    return None


def wall_ms_from_anchor(ts_us: int, anchor_us: int | None) -> float | None:
    if anchor_us is None:
        return None
    return (ts_us - anchor_us) / 1000.0


def format_wall_local(ts_us: int) -> str:
    """ISO-local time for a span (same wall basis as browser Date / OTLP export)."""
    dt = datetime.fromtimestamp(ts_us / 1_000_000, tz=timezone.utc).astimezone()
    return dt.isoformat(timespec="milliseconds")


def sql_escape(value: str) -> str:
    return value.replace("'", "''")


def session_id_where(session_id: str) -> str:
    """Match client + server spans (canonical id, legacy server columns)."""
    sid = sql_escape(session_id)
    return (
        f"({SESSION_ID_SQL} = '{sid}' OR {LEGACY_SESSION_ID_SQL} = '{sid}')"
    )


def player_id_from_row(row: dict[str, Any]) -> str:
    return str(row.get(PLAYER_ID_SQL) or row.get(LEGACY_PLAYER_ID_SQL) or "")


def parse_wall_range(spec: str | None) -> tuple[float, float] | None:
    if not spec:
        return None
    spec = spec.strip().lower().rstrip("s")
    if "-" not in spec:
        raise SystemExit("--wall-s must be MIN-MAX seconds, e.g. 18-22")
    lo_s, hi_s = spec.split("-", 1)
    return float(lo_s) * 1000.0, float(hi_s) * 1000.0


def load_dotenv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.is_file():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        out[key.strip()] = val.strip().strip('"').strip("'")
    return out


def config_from_env(env_path: Path | None = None) -> OoConfig:
    env = load_dotenv(env_path or ROOT / ".env")
    endpoint = env.get("OTEL_EXPORTER_OTLP_HTTP_ENDPOINT", "").rstrip("/")
    if not endpoint:
        raise SystemExit("Missing OTEL_EXPORTER_OTLP_HTTP_ENDPOINT in .env")
    user = env.get("OTEL_OTEL_EXPORTER_OTLP_USERNAME", "")
    password = env.get("OTEL_OTEL_EXPORTER_OTLP_PASSWORD", "")
    if not user:
        raise SystemExit("Missing OTEL_OTEL_EXPORTER_OTLP_USERNAME in .env")
    return OoConfig(base_url=endpoint, username=user, password=password)


def oo_request(cfg: OoConfig, path: str, body: dict[str, Any] | None = None) -> Any:
    url = f"{cfg.base_url}{path}"
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="GET" if body is None else "POST",
        headers={
            "Authorization": cfg.auth_header,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        raise SystemExit(f"OpenObserve HTTP {e.code}: {detail[:800]}") from e


def stream_time_bounds(cfg: OoConfig) -> tuple[int, int]:
    data = oo_request(
        cfg, f"/streams/{cfg.stream}/schema?type=traces"
    )
    stats = data.get("stats") or {}
    t0 = int(stats.get("doc_time_min") or 0)
    t1 = int(stats.get("doc_time_max") or 0)
    if t0 <= 0 or t1 <= 0:
        raise SystemExit("Could not read trace stream doc_time_min/max")
    # Ingest can lag; widen end bound for searches.
    return t0, t1 + int(3.6e9)


def search_sql(
    cfg: OoConfig,
    sql: str,
    *,
    start_time: int,
    end_time: int,
    page_size: int = 500,
    max_rows: int | None = None,
) -> Iterator[dict[str, Any]]:
    fetched = 0
    offset = 0
    while True:
        body = {
            "query": {
                "sql": sql,
                "start_time": start_time,
                "end_time": end_time,
                "from": offset,
                "size": page_size,
            }
        }
        data = oo_request(cfg, f"/_search?type=traces", body)
        hits: list[dict[str, Any]] = data.get("hits") or []
        if not hits:
            break
        for row in hits:
            yield row
            fetched += 1
            if max_rows is not None and fetched >= max_rows:
                return
        offset += len(hits)
        # OpenObserve often reports total=size on the first page; keep paging while full.
        if len(hits) < page_size:
            break


def _first_float(row: dict[str, Any], *keys: str) -> float | None:
    for k in keys:
        v = row.get(k)
        if v is None or v == "":
            continue
        try:
            return float(v)
        except (TypeError, ValueError):
            continue
    return None


def _first_int(row: dict[str, Any], *keys: str) -> int | None:
    for k in keys:
        v = row.get(k)
        if v is None or v == "":
            continue
        try:
            return int(float(v))
        except (TypeError, ValueError):
            continue
    return None


def row_to_server(row: dict[str, Any]) -> ServerRow:
    acc_raw = row.get("accepted")
    accepted: bool | None
    if acc_raw is None or acc_raw == "":
        accepted = None
    elif isinstance(acc_raw, bool):
        accepted = acc_raw
    else:
        accepted = str(acc_raw).lower() in ("1", "true", "yes")
    return ServerRow(
        ts=int(row.get("_timestamp") or 0),
        operation=str(row.get("operation_name") or ""),
        player_id=player_id_from_row(row),
        session_elapsed_ms=_first_int(row, SESSION_ELAPSED_MS_SQL),
        accepted=accepted,
        raw=row,
    )


def row_to_span(row: dict[str, Any]) -> SpanRow:
    return SpanRow(
        ts=int(row.get("_timestamp") or 0),
        operation=str(row.get("operation_name") or ""),
        tab_id=str(row.get(TAB_ID_SQL) or ""),
        player_id=player_id_from_row(row),
        session_elapsed_ms=_first_int(
            row,
            SESSION_ELAPSED_MS_SQL,
            "paintsessionelapsedms",
            "sessionelapsedms",
        ),
        x=_first_float(row, "x", "paintedx"),
        y=_first_float(row, "y", "paintedy"),
        wire_x=_first_float(row, "wirex", "wirecursorx"),
        wire_y=_first_float(row, "wirey", "wirecursory"),
        remote_player_id=str(row.get("remoteplayerid") or ""),
        raw=row,
    )


def fetch_server_rows(
    cfg: OoConfig,
    session_id: str,
    *,
    start_time: int,
    end_time: int,
    operations: Sequence[str] | None = None,
    max_rows: int | None = 100_000,
) -> list[dict[str, Any]]:
    where = [
        "service_name = 'jigsaw-gg-server'",
        session_id_where(session_id),
    ]
    if operations:
        ops = ", ".join(f"'{o}'" for o in operations)
        where.append(f"operation_name IN ({ops})")
    sql = (
        "SELECT * FROM \"default\" WHERE "
        + " AND ".join(where)
        + " ORDER BY _timestamp ASC"
    )
    return list(
        search_sql(cfg, sql, start_time=start_time, end_time=end_time, max_rows=max_rows)
    )


def fetch_session_rows(
    cfg: OoConfig,
    session_id: str,
    *,
    start_time: int,
    end_time: int,
    operations: Sequence[str] | None = None,
    tab_id: str | None = None,
    max_rows: int | None = 50_000,
) -> list[dict[str, Any]]:
    sid = sql_escape(session_id)
    where = [f"{SESSION_ID_SQL} = '{sid}'"]
    if tab_id:
        where.append(f"{TAB_ID_SQL} = '{tab_id}'")
    if operations:
        ops = ", ".join(f"'{o}'" for o in operations)
        where.append(f"operation_name IN ({ops})")
    sql = (
        "SELECT * FROM \"default\" WHERE "
        + " AND ".join(where)
        + " ORDER BY _timestamp ASC"
    )
    return list(
        search_sql(cfg, sql, start_time=start_time, end_time=end_time, max_rows=max_rows)
    )


def guess_tab_roles(rows: Iterable[SpanRow]) -> tuple[str | None, str | None, dict[str, str]]:
    """Return (mover_tab, observer_tab, tab_id -> player_id)."""
    by_tab: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    players: dict[str, str] = {}
    for s in rows:
        if s.tab_id:
            by_tab[s.tab_id][s.operation] += 1
            if s.player_id:
                players[s.tab_id] = s.player_id
    mover_tab: str | None = None
    observer_tab: str | None = None
    best_mover = -1
    best_observer = -1
    for tab, ops in by_tab.items():
        mover_score = ops.get("cursor.local", 0) + ops.get("game.relay.cursor_uplink", 0)
        observer_score = (
            ops.get("game.relay.wire_cursor", 0)
            + ops.get("cursor.remote", 0)
            + ops.get("game.relay.observer_lag", 0)
        )
        if mover_score > best_mover:
            best_mover = mover_score
            mover_tab = tab
        if observer_score > best_observer:
            best_observer = observer_score
            observer_tab = tab
    if mover_tab == observer_tab and len(by_tab) > 1:
        # Both roles on one tab when only one player moved: pick other tab as observer
        for tab in by_tab:
            if tab != mover_tab:
                observer_tab = tab
                break
    return mover_tab, observer_tab, players


@dataclass
class TickGap:
    tab_id: str
    prev_ts: int
    next_ts: int
    gap_ms: float
    prev_tick_id: int | None
    next_tick_id: int | None
    prev_sess_ms: int | None
    next_sess_ms: int | None


def find_tick_gaps(spans: Iterable[SpanRow], *, min_gap_ms: float) -> list[TickGap]:
    by_tab: dict[str, list[SpanRow]] = defaultdict(list)
    for s in spans:
        if s.operation != "game.relay.tick_ingress":
            continue
        by_tab[s.tab_id].append(s)
    gaps: list[TickGap] = []
    for tab, ticks in by_tab.items():
        ticks.sort(key=lambda t: t.ts)
        for i in range(1, len(ticks)):
            prev, cur = ticks[i - 1], ticks[i]
            gap = (cur.ts - prev.ts) / 1000.0
            if gap < min_gap_ms:
                continue
            gaps.append(
                TickGap(
                    tab_id=tab,
                    prev_ts=prev.ts,
                    next_ts=cur.ts,
                    gap_ms=gap,
                    prev_tick_id=_first_int(prev.raw, "tickid"),
                    next_tick_id=_first_int(cur.raw, "tickid"),
                    prev_sess_ms=prev.session_elapsed_ms,
                    next_sess_ms=cur.session_elapsed_ms,
                )
            )
    gaps.sort(key=lambda g: g.gap_ms, reverse=True)
    return gaps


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


def print_wall_clock_note(anchor_us: int | None) -> None:
    print("## Wall clock vs overlay session clock")
    print(
        "  overlay: `jigsaw.session.elapsed_ms` on spans (server envelope; can regress)."
    )
    print(
        "  wall: span `_timestamp` when the browser exported the event (~ Date.now() in that tab)."
    )
    if anchor_us is not None:
        print(
            f"  wall anchor: first of {SESSION_ANCHOR_OPS} @ {format_wall_local(anchor_us)}"
        )
        print("  wall_s = seconds since that anchor (preferred for local 'around 20s' marks).")
    else:
        print("  wall anchor: not found (no game.session.live / world.ready in pull).")
    print()


def print_session_report(
    session_id: str,
    rows: list[dict[str, Any]],
    *,
    mover_tab: str | None,
    observer_tab: str | None,
    min_gap_ms: float,
    server_rows: list[dict[str, Any]] | None = None,
    wall_ms_range: tuple[float, float] | None = None,
    stale_wire_ms: float = 500.0,
) -> None:
    anchor_us = wall_anchor_us(rows)
    print_wall_clock_note(anchor_us)

    spans = [row_to_span(r) for r in rows]
    if wall_ms_range is not None:
        lo, hi = wall_ms_range
        spans = [
            s
            for s in spans
            if anchor_us is not None
            and (w := wall_ms_from_anchor(s.ts, anchor_us)) is not None
            and lo <= w <= hi
        ]
        print(f"## Filter wall_ms in [{lo:.0f}, {hi:.0f}]  ({len(spans)} spans)\n")

    if not mover_tab or not observer_tab:
        mt, ot, players = guess_tab_roles(spans)
        mover_tab = mover_tab or mt
        observer_tab = observer_tab or ot
        print("## Tab roles (auto)")
        print(f"  mover_tab:   {mover_tab}  player={players.get(mover_tab or '', '')}")
        print(f"  observer_tab: {observer_tab}  player={players.get(observer_tab or '', '')}")
    else:
        print("## Tab roles (explicit)")
        print(f"  mover_tab:    {mover_tab}")
        print(f"  observer_tab: {observer_tab}")

    ops_by_tab: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for s in spans:
        ops_by_tab[s.tab_id][s.operation] += 1

    print("\n## Operation counts")
    for tab in sorted(ops_by_tab):
        label = "mover" if tab == mover_tab else "observer" if tab == observer_tab else "other"
        print(f"  [{label}] {tab}")
        for op, c in sorted(ops_by_tab[tab].items(), key=lambda x: (-x[1], x[0])):
            role = OP_ROLE.get(op, "")
            suffix = f" ({role})" if role else ""
            print(f"    {c:5d}  {op}{suffix}")

    clock = [s for s in spans if s.operation in ("game.session.clock_regressed", "game.session.clock_catch_up")]
    by_tab_clock: dict[str, int] = defaultdict(int)
    max_reg = 0
    for s in clock:
        by_tab_clock[s.tab_id] += 1
        reg = _first_int(s.raw, "regressionms", "jumpms") or 0
        max_reg = max(max_reg, reg)
    if clock:
        print("\n## Session clock anomalies")
        for tab, c in sorted(by_tab_clock.items(), key=lambda x: -x[1]):
            print(f"  {tab}: {c} events")
        print(f"  max regression/jump ms: {max_reg}")
        print("  (jigsaw_session_elapsed_ms on noisy tabs may be unreliable)")

    print(f"\n## Tick ingress gaps (>{min_gap_ms:.0f} ms)")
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
        if s.tab_id == mover_tab and s.operation in ("game.relay.cursor_uplink", "cursor.local")
    ]
    wire = [
        s
        for s in spans
        if s.tab_id == observer_tab
        and s.operation == "game.relay.wire_cursor"
        and (not remote or s.remote_player_id == remote)
    ]
    paint = [
        s
        for s in spans
        if s.tab_id == observer_tab
        and s.operation in ("cursor.remote", "game.relay.observer_lag")
        and (not remote or s.remote_player_id == remote)
    ]
    servers: list[ServerRow] = []
    if server_rows:
        servers = [row_to_server(r) for r in server_rows]

    if uplink:
        print("\n## Mover vs observer wire (per uplink)")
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
        if lag_wire:
            lag_wire.sort()
            print(
                f"  wire lag ms (uplink_ts - last wire): "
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
            [s for s in uplink if s.operation == "game.relay.cursor_uplink"],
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


def cmd_session(args: argparse.Namespace) -> None:
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    ops = None
    if args.light:
        ops = list(OP_ROLE.keys()) + list(SESSION_ANCHOR_OPS) + [
            "game.heartbeat.slow",
            "game.play.connect",
        ]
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
        stale_wire_ms=args.stale_wire_ms,
    )


def cmd_tick_gaps(args: argparse.Namespace) -> None:
    cfg = config_from_env()
    t0, t1 = stream_time_bounds(cfg)
    rows = fetch_session_rows(
        cfg,
        args.session_id,
        start_time=t0,
        end_time=t1,
        operations=["game.relay.tick_ingress"],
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
        "cursor.local",
        "game.relay.cursor_uplink",
        "game.relay.held_uplink",
        "game.relay.wire_cursor",
        "cursor.remote",
        "game.relay.observer_lag",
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

    uplink = [s for s in spans if s.tab_id == mover_tab and s.operation == "game.relay.cursor_uplink"]
    wire = [
        s
        for s in spans
        if s.tab_id == observer_tab and s.operation == "game.relay.wire_cursor"
    ]
    paint = [s for s in spans if s.tab_id == observer_tab and s.operation == "cursor.remote"]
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
        "game.relay.cursor_uplink",
        "game.relay.held_uplink",
        "game.relay.wire_cursor",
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
        if s.tab_id == mover_tab and s.operation == "game.relay.cursor_uplink"
    ]
    wire = [
        s
        for s in spans
        if s.tab_id == observer_tab and s.operation == "game.relay.wire_cursor"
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
        if s.operation.startswith("game.session.clock"):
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

    p_pull = sub.add_parser("pull", help="Run SQL and emit JSONL")
    p_pull.add_argument("sql")
    p_pull.add_argument("--start-time", type=int, default=None)
    p_pull.add_argument("--end-time", type=int, default=None)
    p_pull.add_argument("--max-rows", type=int, default=10_000)
    p_pull.set_defaults(func=cmd_pull)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
