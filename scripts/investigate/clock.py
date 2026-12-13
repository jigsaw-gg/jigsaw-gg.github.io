"""Wall-clock, overlay-session windows, and lag percentiles."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Iterable, Sequence

from .config import PLAY_READY_OPS, SESSION_ANCHOR_OPS
from .rows import SpanRow, span_event_time_us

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
        if s.tab_id == tab_id and s.operation == "game_relay_tick_ingress"
    ]
    if first_ticks and anchor_us is not None:
        first_ticks.sort(key=lambda t: t.ts)
        w = wall_ms_from_anchor(first_ticks[0].ts, anchor_us)
        if w is not None:
            return w / 1000.0, "game_relay_tick_ingress (first)"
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
        and s.operation == "game_relay_tick_ingress"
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

def parse_wall_range(spec: str | None) -> tuple[float, float] | None:
    if not spec:
        return None
    spec = spec.strip().lower().rstrip("s")
    if "-" not in spec:
        raise SystemExit("--wall-s must be MIN-MAX seconds, e.g. 18-22")
    lo_s, hi_s = spec.split("-", 1)
    return float(lo_s) * 1000.0, float(hi_s) * 1000.0

def _percentile_ms(values_us: list[int], p: float) -> float:
    if not values_us:
        return 0.0
    xs = sorted(values_us)
    idx = min(len(xs) - 1, int(len(xs) * p))
    return xs[idx] / 1000.0
