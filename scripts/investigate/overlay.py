"""Map an overlay-session band onto wall time and per-tab span counts."""

from __future__ import annotations

from collections import defaultdict
from typing import Sequence

from .clock import (
    format_wall_local,
    play_ready_wall_s,
    spans_in_ingest_wall_us,
    spans_in_wall_us,
    tick_ingress_overlay_band,
    wall_ms_from_anchor,
)
from .config import SESSION_ELAPSED_MS_SQL
from .diagnosis import print_overlay_diagnosis
from .rows import SpanRow, tab_hidden_from_row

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
        f"(envelope on `{anchor_tab}` `game_relay_tick_ingress`)"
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
            if s.operation == "game_relay_tick_ingress"
        ]
        if tick_hid:
            print(
                f"    tick_ingress hidden={hidden_n}/{len(tick_hid)} "
                f"(jigsaw_tab_hidden)"
            )
        envelopes = sum(
            1 for s in in_wall if s.operation == "game_relay_tick_envelope"
        )
        ingress = sum(1 for s in in_wall if s.operation == "game_relay_tick_ingress")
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

    print_overlay_diagnosis(
        spans,
        anchor_us=anchor_us,
        observer_tab=observer_tab,
        mover_tab=mover_tab,
        t0=t0,
        t1=t1,
        wall_hi=wall_hi,
        anchor_ticks=anchor_ticks,
    )
