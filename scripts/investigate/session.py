"""Session report: clocks, tab roles, counts, and sync sections."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from .clock import wall_anchor_us, wall_ms_from_anchor
from .config import OP_ROLE
from .export_lag import print_export_lag_section, print_wall_clock_note
from .gaps import guess_tab_roles
from .overlay import print_overlay_window_report
from .rows import _first_int, row_to_span
from .sync import print_session_sync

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

    clock = [s for s in spans if s.operation in ("game_session_clock_regressed", "game_session_clock_catch_up")]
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

    print_session_sync(
        spans,
        mover_tab=mover_tab,
        observer_tab=observer_tab,
        min_gap_ms=min_gap_ms,
        anchor_us=anchor_us,
        server_rows=server_rows,
        wall_ms_range=wall_ms_range,
        stale_wire_ms=stale_wire_ms,
    )
