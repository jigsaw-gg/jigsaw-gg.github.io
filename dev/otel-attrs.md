# OTEL attribute contract (client + server)

## `operation_name` and `service_name`

Use **snake_case** with **no dots** for span names (`operation_name` in OpenObserve) and OTLP `service.name`:

| Service | `service_name` |
| ------- | -------------- |
| Browser client | `jigsaw_gg` |
| Game server | `jigsaw_gg_server` |

Examples: `game_presentation_phase`, `piece_remote`, `cursor_local`, `game_board_gap`, `rpc_unary`, server `claim` / `release` / `move_held` / `merge` / `board_gap`.

## OTLP attribute names (OpenObserve SQL)

Emit **snake_case** keys with **no dots** on every span attribute. The same string is used in code, OTLP, and OpenObserve SQL columns.

| OTLP attribute | Role |
|----------------|------|
| `jigsaw_session_id` | Play room id (`/play/?id=…`, same as proto `game_id`) |
| `jigsaw_player_id` | Crockford Base32 player in that room |
| `jigsaw_tab_id` | Browser document tab |
| `jigsaw_tab_hidden` | Background tab (`document.visibilityState === 'hidden'`) |
| `jigsaw_tab_has_focus` | System focus (`document.hasFocus()`) |
| `jigsaw_tab_visibility_state` | `document.visibilityState` |
| `jigsaw_session_elapsed_ms` | Live-room clock from `ServerEnvelope` |
| `jigsaw_transport` | `webtransport` / `websocket` |
| `jigsaw_otel_category` | Category filter token |
| `web_commit_sha` | Client bundle HEAD |
| `web_files_sha` | Client build input digest |
| `details_1` / `details_2` / `details_3` | Human summaries per `operation_name` |

The browser normalizes keys at export (`apps/web/src/otel/keys.ts`): dots → underscores, then camelCase → snake_case. Call sites may still use camelCase field names in `event()` payloads.

**Table view:** `details_*` are short human summaries per `operation_name` (coords, rpc name, tab→session join, etc.). Typed attrs remain for aggregates; do not duplicate operation identity into `details_*` when it already appears in `operation_name`.

**Pitfalls:** (1) Legacy server-only columns without dots: `game_id`, `player_id` (duplicates of session/player). (2) Custom attribute names are lowercased snake_case after normalization — use `StreamSchema` when a column 404s.

## Trace timestamps (client browser spans)

| Field | Meaning |
| ----- | ------- |
| OTLP `start_time` / `end_time` | When the span was opened and closed in the tab (`event()` is instant: both ≈ call time). In OpenObserve these are often stored in **nanoseconds**; `_timestamp` is **microseconds** — normalize before comparing. Use **event** time for ordering and cross-tab wall alignment. |
| OpenObserve `_timestamp` | **Ingest / document** time when the row was indexed — not the scheduled sampling instant. Often **later** than `start_time` because the web SDK **batches** exports (`BatchSpanProcessor`, ~1s) and **background tabs throttle** `setTimeout`, so backlog may flush on refocus. |

`./scripts/otel_investigate.py session` reports **export lag** (`_timestamp` − `start_time`) per tab and can flag `OBSERVER_EXPORT_BACKLOG` when ticks fall in a wall window by ingest time but not by event time.

| Attribute | Role | Client | Server |
|-----------|------|--------|--------|
| `jigsaw_session_id` | Play room id (`/play/?id=…`, same as proto `game_id`) | Always when play mounted; explicit on lobby RPC | Always when room known |
| `jigsaw_player_id` | Crockford Base32 player in that room | Per-span when known | Per-span when known |
| `jigsaw_tab_id` | Browser document tab | Yes | — |
| `jigsaw_session_elapsed_ms` | Live-room clock from `ServerEnvelope` | Extrapolated locally | Snapshot at span |
| `jigsaw_transport` | `webtransport` / `websocket` | When connected | — |

Legacy (still written on server for older queries / dashboards):

- `game_id` — duplicate of `jigsaw_session_id`
- `player_id` — duplicate of `jigsaw_player_id`

Do **not** use `jigsaw.game.id` on new client spans (deprecated duplicate of session id).

**Server `OTEL_ENABLED_FOR`:** same tokens as the browser client — empty, `all`, and `*`
enable every category. Semicolon list uses `bootstrap`, `networking`, `piece-logic`, `input`.

Server `board_gap` (`piece-logic`) is independent of client **Send telemetry**.
Useful columns: `source` (`attach` / `merge` / `release` / `force_release` /
`rotate` / `untangle` / `tick`), `board_rev`, `max_gap_q`, `max_gap_px`,
`snap_q`, `snap_px`, `hole`, `piece_index`, `neighbor_index`, `group_id`,
`col`, `row`, `neighbor_col`, `neighbor_row`, `piece_x_q`, `piece_y_q`,
`neighbor_x_q`, `neighbor_y_q`, `connected_by_player_id`.

Server `release` (`piece-logic`) records whether the room kept the client's
resting poses. Useful columns: `poses_kept`, `pose_count`, `gap_before_q`,
`gap_after_q`, `snap_q`, `rotation`. `poses_kept=false` means the proposed
layout opened a larger intra-group hole than the board already had, so the
previous x/y stayed.

Client `game_release_send` (`piece-logic`) records the releasing tab's view of
that same layout: `max_gap_px`, `snap_px`, `hole`, `rotation`,
`mixed_rotation`, plus the existing `member_count`, `last_world_tick_id`, and
`last_board_rev`. The next board tick while that release is still pending
emits `game_release_tick` with `pending_pieces`, `skipped_relay_local`, and
`skipped_stale_rev`, then a `game_board_gap` row with `source=release`.