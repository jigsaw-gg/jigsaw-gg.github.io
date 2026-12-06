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
  ./scripts/otel_investigate.py session BKVZ... --mover-tab J8QM... --overlay-s 10-20
  ./scripts/otel_investigate.py release SESSION_ID --observer-tab TAB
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


# SQL column names (canonical snake_case OTLP keys; legacy dotted forms still map).
SESSION_ID_SQL = "jigsaw_session_id"
LEGACY_SESSION_ID_SQL = "game_id"
PLAYER_ID_SQL = "jigsaw_player_id"
LEGACY_PLAYER_ID_SQL = "player_id"
TAB_ID_SQL = "jigsaw_tab_id"
SESSION_ELAPSED_MS_SQL = "jigsaw_session_elapsed_ms"
TAB_HIDDEN_SQL = "jigsaw_tab_hidden"

PLAY_READY_OPS = frozenset(
    {
        "game.play.connect",
        "game.play.welcome",
        "game.world.ready",
        "game.join",
    }
)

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
    "game.relay.tick_envelope": "tick_envelope",
    "game.tick.drop_not_ready": "tick_reject",
    "game.world.stream_stale": "stream_stale",
    "game.resync.send": "resync",
    "game.tab.visibility": "tab_vis",
    "game.tab.focus": "tab_vis",
    "game.otel.export_pulse": "otel_pulse",
    "piece.remote": "observer_piece",
    "game.presentation.phase": "presentation_phase",
    "game.presentation.piece_pose_jump": "piece_jump",
    "game.presentation.release_tick": "release_tick",
}

LIGHT_FETCH_EXTRA_OPS = (
    "game.heartbeat.slow",
    "game.play.connect",
    "game.play.welcome",
    "game.join",
    "game.get",
    "game.relay.tick_envelope",
    "game.tab.visibility",
    "game.world.stream_stale",
    "game.resync.send",
    "game.tick.drop_not_ready",
    "game.pose_snapshot",
)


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


def span_event_time_us(row: dict[str, Any]) -> int:
    """When the span was created in the browser (OTLP start_time if present)."""
    start = _first_int(row, "start_time", "starttime")
    ingest = int(row.get("_timestamp") or 0)
    if start and start > 0:
        # OpenObserve traces: `start_time` is often nanoseconds; `_timestamp` is µs.
        if ingest and start > ingest * 100:
            return start // 1000
        if start > 10**17:
            return start // 1000
        return start
    return ingest


def span_ingest_time_us(row: dict[str, Any]) -> int:
    """OpenObserve row time (`_timestamp`) — ingest / index time, not always event time."""
    return int(row.get("_timestamp") or 0)


def span_export_lag_us(row: dict[str, Any]) -> int | None:
    """Ingest minus OTLP start_time — batching + background-tab export delay."""
    event = span_event_time_us(row)
    ingest = span_ingest_time_us(row)
    if not event or not ingest:
        return None
    lag = ingest - event
    return lag if lag >= 0 else None


@dataclass
class SpanRow:
    ts: int  # event time (start_time preferred over _timestamp)
    ingest_ts: int
    export_lag_us: int | None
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
        found.append(span_event_time_us(row))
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


def parse_overlay_range(spec: str | None) -> tuple[int, int] | None:
    """Overlay session clock window in ms (`jigsaw.session.elapsed_ms` on tick_ingress)."""
    if not spec:
        return None
    if "-" not in spec:
        raise SystemExit("--overlay-s must be MIN-MAX overlay seconds, e.g. 10-20")
    a, b = spec.split("-", 1)
    lo_s, hi_s = float(a.strip()), float(b.strip())
    if lo_s < 0 or hi_s < lo_s:
        raise SystemExit("--overlay-s: MIN must be <= MAX and non-negative")
    return int(lo_s * 1000), int(hi_s * 1000)


def tab_hidden_from_row(row: dict[str, Any]) -> bool | None:
    val = row.get(TAB_HIDDEN_SQL)
    if val is None:
        val = row.get("tabhidden")  # legacy / occasional lowercase
    if val is None:
        return None
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return bool(val)
    s = str(val).strip().lower()
    if s in ("true", "1", "yes"):
        return True
    if s in ("false", "0", "no"):
        return False
    return None


def play_ready_wall_s(
    spans: Sequence[SpanRow], tab_id: str, anchor_us: int | None
) -> tuple[float | None, str | None]:
    """Earliest wall_s for connect / welcome / world.ready on a tab."""
    if anchor_us is None:
        return None, None
    best_s: float | None = None
    best_op: str | None = None
    for s in spans:
        if s.tab_id != tab_id or s.operation not in PLAY_READY_OPS:
            continue
        w = wall_ms_from_anchor(s.ts, anchor_us)
        if w is None:
            continue
        sec = w / 1000.0
        if best_s is None or sec < best_s:
            best_s = sec
            best_op = s.operation
    if best_s is not None:
        return best_s, best_op
    first_ticks = [
        s
        for s in spans
        if s.tab_id == tab_id and s.operation == "game.relay.tick_ingress"
    ]
    if first_ticks and anchor_us is not None:
        first_ticks.sort(key=lambda t: t.ts)
        w = wall_ms_from_anchor(first_ticks[0].ts, anchor_us)
        if w is not None:
            return w / 1000.0, "game.relay.tick_ingress (first)"
    return best_s, best_op


def tick_ingress_overlay_band(
    spans: Sequence[SpanRow],
    tab_id: str,
    sess_lo: int,
    sess_hi: int,
) -> list[SpanRow]:
    out = [
        s
        for s in spans
        if s.tab_id == tab_id
        and s.operation == "game.relay.tick_ingress"
        and s.session_elapsed_ms is not None
        and sess_lo <= s.session_elapsed_ms <= sess_hi
    ]
    out.sort(key=lambda t: t.ts)
    return out


def spans_in_wall_us(
    spans: Sequence[SpanRow], tab_id: str, t0_us: int, t1_us: int
) -> list[SpanRow]:
    return [s for s in spans if s.tab_id == tab_id and t0_us <= s.ts <= t1_us]


def spans_in_ingest_wall_us(
    spans: Sequence[SpanRow], tab_id: str, t0_us: int, t1_us: int
) -> list[SpanRow]:
    """Same window but by OpenObserve ingest `_timestamp` (export-time skew)."""
    return [s for s in spans if s.tab_id == tab_id and t0_us <= s.ingest_ts <= t1_us]


def print_overlay_window_report(
    spans: Sequence[SpanRow],
    *,
    anchor_us: int | None,
    anchor_tab: str,
    observer_tab: str | None,
    mover_tab: str | None,
    sess_lo: int,
    sess_hi: int,
) -> None:
    """Correlate mover overlay clock band to wall time and observer play health."""
    print(
        f"\n## Overlay window {sess_lo // 1000}–{sess_hi // 1000} s "
        f"(envelope on `{anchor_tab}` `game.relay.tick_ingress`)"
    )
    anchor_ticks = tick_ingress_overlay_band(spans, anchor_tab, sess_lo, sess_hi)
    if not anchor_ticks:
        print(
            f"  No tick_ingress on tab {anchor_tab} with "
            f"{SESSION_ELAPSED_MS_SQL} in [{sess_lo}, {sess_hi}]."
        )
        print("  Widen --overlay-s or check clock regressions on that tab.")
        return

    t0, t1 = anchor_ticks[0].ts, anchor_ticks[-1].ts
    wall_lo = wall_ms_from_anchor(t0, anchor_us)
    wall_hi = wall_ms_from_anchor(t1, anchor_us)
    print(
        f"  anchor ticks: {len(anchor_ticks)}  "
        f"envelope sess {anchor_ticks[0].session_elapsed_ms}–{anchor_ticks[-1].session_elapsed_ms} ms"
    )
    if wall_lo is not None and wall_hi is not None:
        print(
            f"  wall window: {format_wall_local(t0)} … {format_wall_local(t1)}  "
            f"(wall_s {wall_lo / 1000:.2f}–{wall_hi / 1000:.2f}, "
            f"duration {(t1 - t0) / 1000:.0f} ms)"
        )
        print(
            f"  hint: join filter  --wall-s "
            f"{max(0, int(wall_lo / 1000) - 1)}-{int(wall_hi / 1000) + 1}"
        )

    for tab_id, role in ((mover_tab, "mover"), (observer_tab, "observer")):
        if not tab_id:
            continue
        band = tick_ingress_overlay_band(spans, tab_id, sess_lo, sess_hi)
        in_wall = spans_in_wall_us(spans, tab_id, t0, t1)
        hidden_n = sum(
            1 for s in in_wall if tab_hidden_from_row(s.raw) is True
        )
        print(f"\n  [{role}] {tab_id}")
        ready_s, ready_op = play_ready_wall_s(spans, tab_id, anchor_us)
        if ready_s is not None:
            print(f"    play join: wall_s≈{ready_s:.2f} ({ready_op})")
        else:
            print("    play join: no game.play.* / world.ready / join in pull")
        in_wall_ingest = spans_in_ingest_wall_us(spans, tab_id, t0, t1)
        print(f"    tick_ingress in overlay band: {len(band)}")
        print(
            f"    spans in wall window (event start_time): {len(in_wall)}"
        )
        if len(in_wall_ingest) != len(in_wall):
            print(
                f"    spans in wall window (ingest _timestamp): {len(in_wall_ingest)}"
            )
        if in_wall:
            by_op: dict[str, int] = defaultdict(int)
            for s in in_wall:
                by_op[s.operation] += 1
            top = sorted(by_op.items(), key=lambda x: -x[1])[:12]
            print("    ops in wall window:")
            for op, c in top:
                print(f"      {c:4d}  {op}")

        tick_hid = [
            s
            for s in in_wall
            if s.operation == "game.relay.tick_ingress"
        ]
        if tick_hid:
            print(
                f"    tick_ingress hidden={hidden_n}/{len(tick_hid)} "
                f"(jigsaw_tab_hidden)"
            )
        envelopes = sum(
            1 for s in in_wall if s.operation == "game.relay.tick_envelope"
        )
        ingress = sum(1 for s in in_wall if s.operation == "game.relay.tick_ingress")
        if envelopes or ingress:
            print(
                f"  tick path: envelope={envelopes}  ingress={ingress}  "
                f"(envelope only while tab hidden; ingress = onTick applied)"
            )
            if envelopes > 0 and ingress == 0:
                print(
                    "    → ticks delivered but not applied (onTick early exit / "
                    "board not ready — check game.tick.stale / drop_not_ready)"
                )
            if envelopes == 0 and ingress == 0 and ready_s is not None and wall_lo is not None:
                if ready_s * 1000 > wall_hi:
                    print(
                        "    → observer not in play during this wall window "
                        f"(joined wall_s≈{ready_s:.1f} after window ends)"
                    )

    if observer_tab and anchor_us is not None:
        print("\n  Diagnosis (observer vs mover overlay band):")
        obs_ready, _ = play_ready_wall_s(spans, observer_tab, anchor_us)
        obs_wall = spans_in_wall_us(spans, observer_tab, t0, t1)
        obs_ingress = [
            s for s in obs_wall if s.operation == "game.relay.tick_ingress"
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
                if s.operation == "game.relay.tick_ingress"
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
                        and s.operation == "game.relay.tick_ingress"
                        and s.ts < t0
                    ),
                    default=None,
                )
                after = min(
                    (
                        s.ts
                        for s in spans
                        if s.tab_id == observer_tab
                        and s.operation == "game.relay.tick_ingress"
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
                if s.operation == "game.relay.observer_lag"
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
            if s.operation in ("cursor.local", "game.relay.cursor_uplink")
        ]
        wire_w = [
            s
            for s in spans_in_wall_us(spans, observer_tab, t0, t1)
            if s.operation == "game.relay.wire_cursor"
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


def _first_str(row: dict[str, Any], *keys: str) -> str | None:
    for k in keys:
        v = row.get(k)
        if v is None or v == "":
            continue
        return str(v)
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
        ts=span_event_time_us(row),
        ingest_ts=span_ingest_time_us(row),
        export_lag_us=span_export_lag_us(row),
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


def _percentile_ms(values_us: list[int], p: float) -> float:
    if not values_us:
        return 0.0
    xs = sorted(values_us)
    idx = min(len(xs) - 1, int(len(xs) * p))
    return xs[idx] / 1000.0


def print_export_lag_section(
    spans: Sequence[SpanRow],
    *,
    mover_tab: str | None,
    observer_tab: str | None,
) -> None:
    """Quantify OTLP start_time vs OpenObserve `_timestamp` (export / ingest delay)."""
    focus_ops = (
        "game.relay.tick_ingress",
        "game.relay.tick_envelope",
        "game.relay.observer_lag",
        "game.heartbeat.slow",
    "game.tab.visibility",
    "game.tab.focus",
    "game.otel.export_pulse",
)
    by_tab: dict[str, list[int]] = defaultdict(list)
    ingest_gaps: dict[str, int] = defaultdict(int)
    for s in spans:
        if s.operation not in focus_ops or s.export_lag_us is None:
            continue
        by_tab[s.tab_id].append(s.export_lag_us)
        if s.export_lag_us > 2_000_000:
            ingest_gaps[s.tab_id] += 1
    if not by_tab:
        print("\n## OTLP export lag (start_time vs ingest)")
        print("  (no start_time on pulled rows — OpenObserve may omit it; using event time = _timestamp)")
        return

    print("\n## OTLP export lag (start_time vs ingest `_timestamp`)")
    print(
        "  event wall timelines use OTLP start_time when present (when the span was created)."
    )
    print(
        "  ingest `_timestamp` is when OpenObserve indexed the row — often later because"
    )
    print(
        "  the browser BatchSpanProcessor batches (~1s) and background tabs throttle timers;"
    )
    print(
        "  refocus / flush can dump a backlog so observer ticks appear missing in an"
    )
    print("  ingest-time window even though events happened earlier (check lag below).")
    for tab in sorted(by_tab):
        lags = by_tab[tab]
        role = (
            "mover"
            if tab == mover_tab
            else "observer"
            if tab == observer_tab
            else "other"
        )
        print(
            f"  [{role}] {tab}: n={len(lags)}  "
            f"lag_ms p50={_percentile_ms(lags, 0.5):.0f} "
            f"p95={_percentile_ms(lags, 0.95):.0f} "
            f"max={max(lags) / 1000:.0f}"
            + (
                f"  batches>2s={ingest_gaps[tab]}"
                if ingest_gaps[tab]
                else ""
            )
        )


def print_wall_clock_note(anchor_us: int | None) -> None:
    print("## Wall clock vs overlay session clock")
    print(
        "  overlay: `jigsaw.session.elapsed_ms` on spans (server envelope; can regress)."
    )
    print(
        "  event wall: OTLP `start_time` when indexed (else `_timestamp`). "
        "Aligns with when `event()` / the span ran in that tab."
    )
    print(
        "  ingest `_timestamp`: when the row landed in OpenObserve — can lag event wall"
    )
    print("  on background observer tabs (export batching, not scheduled sampling time).")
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
    overlay_ms_range: tuple[int, int] | None = None,
    overlay_tab: str | None = None,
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

    shas = {
        str(r.get("web_files_sha") or r.get("webfiles_sha") or "").strip()
        for r in rows
    }
    shas.discard("")
    if shas:
        print("\n## Client bundles in session")
        for sha in sorted(shas)[:5]:
            print(f"  web_files_sha {sha}")
        if len(shas) > 1:
            print(f"  ({len(shas)} distinct bundles — tabs may be on different builds)")

    if overlay_ms_range is not None:
        anchor_tab = overlay_tab or mover_tab
        if not anchor_tab:
            print("\n## Overlay window (skipped)")
            print("  Set --mover-tab or use auto tab roles for --overlay-s.")
        else:
            print_overlay_window_report(
                spans,
                anchor_us=anchor_us,
                anchor_tab=anchor_tab,
                observer_tab=observer_tab,
                mover_tab=mover_tab,
                sess_lo=overlay_ms_range[0],
                sess_hi=overlay_ms_range[1],
            )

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

    print_export_lag_section(
        spans, mover_tab=mover_tab, observer_tab=observer_tab
    )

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
        print("\n## Mover live pointer vs observer wire")
        print(
            "  Compares mover `cursor.local` / `game.relay.cursor_uplink` to observer "
            "`game.relay.wire_cursor` (authoritative pose on observer ticks). "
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


def _raw_float(row: dict[str, Any], *keys: str) -> float | None:
    for key in keys:
        v = row.get(key)
        if v is None or v == "":
            continue
        try:
            return float(v)
        except (TypeError, ValueError):
            continue
    return None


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
        "piece.remote",
        "game.presentation.phase",
        "game.presentation.piece_pose_jump",
        "game.presentation.release_tick",
        "game.relay.observer_lag",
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

    phases = sorted(by_op.get("game.presentation.phase", []), key=span_event_time_us)
    if phases:
        print("\n## game.presentation.phase")
        print("wall_ms\tphase\tgap_px\tpiece\tremote_player")
        for row in phases:
            ts = span_event_time_us(row)
            rel_ms = (ts - release.ts) / 1000.0
            phase = row.get("phase") or row.get("presentationphase") or "?"
            gap = _raw_float(row, "gappx", "gapPx")
            piece = row.get("pieceid") or ""
            rp = row.get("remoteplayerid") or ""
            print(f"{rel_ms:+.1f}\t{phase}\t{gap}\t{piece}\t{rp}")

    jumps = sorted(by_op.get("game.presentation.piece_pose_jump", []), key=span_event_time_us)
    if jumps:
        print("\n## game.presentation.piece_pose_jump")
        print("wall_ms\tjump_px\tphase\tprev_phase\tpiece")
        for row in jumps:
            ts = span_event_time_us(row)
            rel_ms = (ts - release.ts) / 1000.0
            jump = _raw_float(row, "jumppx", "jumpPx")
            phase = row.get("presentationphase") or row.get("presentationPhase") or ""
            prev = row.get("prevpresentationphase") or row.get("prevPresentationPhase") or ""
            piece = row.get("pieceid") or ""
            print(f"{rel_ms:+.1f}\t{jump}\t{phase}\t{prev}\t{piece}")

    pieces = sorted(by_op.get("piece.remote", []), key=span_event_time_us)
    if pieces:
        print("\n## piece.remote (ordered)")
        print("wall_ms\tx\ty\trest_x\trest_y\tgap_px\tphase\tpiece")
        prev_by_piece: dict[str, tuple[float, float]] = {}
        max_jump = 0.0
        max_jump_piece = ""
        for row in pieces:
            ts = span_event_time_us(row)
            rel_ms = (ts - release.ts) / 1000.0
            x = _raw_float(row, "x")
            y = _raw_float(row, "y")
            rx = _raw_float(row, "restx", "restX")
            ry = _raw_float(row, "resty", "restY")
            gap = _raw_float(row, "gappx", "gapPx")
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
        print(f"\n## max consecutive piece.remote step: {max_jump:.2f}px piece={max_jump_piece}")
    else:
        print(
            "\n## No piece.remote in window — enable presentation in OTEL_ENABLED_FOR "
            "on the tab that watches the remote drag."
        )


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
        help="Server release ±window: piece.remote, phase edges, pose jumps",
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


if __name__ == "__main__":
    main()
