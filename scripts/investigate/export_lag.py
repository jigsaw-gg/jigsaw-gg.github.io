"""OTLP start_time versus OpenObserve ingest time."""

from __future__ import annotations

from collections import defaultdict
from typing import Sequence

from .clock import _percentile_ms, format_wall_local
from .config import SESSION_ANCHOR_OPS
from .rows import SpanRow

def print_export_lag_section(
    spans: Sequence[SpanRow],
    *,
    mover_tab: str | None,
    observer_tab: str | None,
) -> None:
    """Quantify OTLP start_time vs OpenObserve `_timestamp` (export / ingest delay)."""
    focus_ops = (
        "game_relay_tick_ingress",
        "game_relay_tick_envelope",
        "game_relay_observer_lag",
        "game_heartbeat_slow",
    "game_tab_visibility",
    "game_tab_focus",
    "game_otel_export_pulse",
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
