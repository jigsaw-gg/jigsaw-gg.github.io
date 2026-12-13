"""Span and server row models, plus OpenObserve field readers."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .config import (
    LEGACY_PLAYER_ID_SQL,
    OP_ROLE,
    PLAYER_ID_SQL,
    SESSION_ELAPSED_MS_SQL,
    TAB_HIDDEN_SQL,
    TAB_ID_SQL,
)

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

def player_id_from_row(row: dict[str, Any]) -> str:
    return str(row.get(PLAYER_ID_SQL) or row.get(LEGACY_PLAYER_ID_SQL) or "")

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
