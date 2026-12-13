"""Tab role guesses and tick-ingress gaps."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Iterable

from .rows import SpanRow, _first_int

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
        mover_score = ops.get("cursor_local", 0) + ops.get("game_relay_cursor_uplink", 0)
        observer_score = (
            ops.get("game_relay_wire_cursor", 0)
            + ops.get("cursor_remote", 0)
            + ops.get("game_relay_observer_lag", 0)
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
        if s.operation != "game_relay_tick_ingress":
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
