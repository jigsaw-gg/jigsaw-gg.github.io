# jigsaw-gg

Monorepo: **`apps/web`** — Vite + React + TypeScript client (GitHub Pages at the domain root). **`apps/server`** — Rust game server (`jigsaw-gg-server` crate). Wire contracts live in repo-root **`proto/`**. Local play: `npm run dev` + `./manage.sh run-rust-server-local` (repo-root `.env` + optional `apps/server/.local.env`; WebTransport certs under `apps/server/certs/`).

Multiplayer: HTTP lobby (`CreateGame` / `JoinGame`) plus WebTransport or WebSocket `/game` play streams (`game.v1` `StreamFrame`s).

## Commands

- Dev server: `npm run dev`
- Production build (what CI runs): `npm run build`
- Lint: `npm run lint`
- Format: `npm run format`

There is no test runner. For a UI change, run the dev server and use the page.

`uvx pre-commit run -a` runs the repo hooks (whitespace, Prettier, ESLint, Rust fmt/check/clippy). `./manage.sh pre-commit` runs that same suite after `git add -A`. Use the wrapper only when the user asked for pre-commit. ESLint includes `eslint-plugin-boundaries` (package import matrix); the `eslint-local` pre-commit hook runs `npx eslint apps/web`.

- Local game server: `./manage.sh run-rust-server-local` (loads repo-root `.env`, then `apps/server/.local.env` when present; needs mkcert files in `apps/server/certs/`)

The Grok Build embedded browser does not trust the local mkcert CA. Its WebTransport handshake fails the certificate check (`CERTIFICATE_VERIFY_FAILED` / certificate unknown) and the client falls back to WebSocket. That is expected. When the server log or the play overlay shows it (`transport=websocket`), leave the fallback in place.

- Regenerate TS protos: `./manage.sh gen-proto` or `npm run gen:proto`
- Docker game server (repo root): `docker compose up --build` (optional `.docker.env` for container OTLP; see root `README.md`)

## Repository layout

| Path           | Role                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/`    | Vite + React client — [apps/web/AGENTS.md](apps/web/AGENTS.md); `public/agents.md` is the live-site LLM page                |
| `apps/server/` | Rust `jigsaw-gg-server` crate — [server README](apps/server/README.md); thin [apps/server/AGENTS.md](apps/server/AGENTS.md) |
| `proto/`       | Canonical `.proto` sources (TS via `buf`, Rust via `apps/server/build.rs`)                                                  |
| `manage.sh`    | `gen-proto`, `run-rust-server-local`, `pre-commit`, …                                                                       |

Deployed **product** notes for crawlers (`/agents.md` on GitHub Pages) live in `apps/web/public/agents.md` — not this file.

## Environment files

| File                     | Consumers                                                                         |
| ------------------------ | --------------------------------------------------------------------------------- |
| `.env` (repo root)       | Vite (`envDir` in `apps/web/vite.config.ts`), `./manage.sh run-rust-server-local` |
| `apps/server/.local.env` | Optional extra exports for `cargo run` (loaded after `.env`)                      |
| `.docker.env`            | `docker compose` only (e.g. OTLP via `host.docker.internal`)                      |

## Source packages

Target layout under `apps/web/src/`: `core`, `otel`, `network`, `jigsaw`, `world`, `draw`, `input`, `play`, `debug`, `ui`, plus bootstrap `app` (`main.tsx` / `App.tsx`). **Default forbid** cross-package imports; allowed edges and migration notes live in [`dev/architecture.md`](dev/architecture.md). Prefer each package’s `index.ts` as the public surface; impl files must not import their own `index.ts`. Legacy folders (`game/`, `puzzle/`, `components/`, …) remain until migrated and are not boundary-checked yet.

## Dev server port

A git worktree does not use Vite's default port. Setup (`.cursor/worktrees.json` → `scripts/setup-worktree.sh`) picks a free port in 20000–49999 and writes it to `.worktree-port`, then ensures `node_modules/.bin/vite` exists. `.worktree-port` is gitignored and stays with the worktree. Vite reads it and binds `127.0.0.1` with `strictPort`, so the server will not move to another port if this one is busy.

Setup also picks free Rust server ports and writes `.worktree-http-port` (TCP lobby / WebSocket) and `.worktree-webtransport-port` (UDP WebTransport). Those files are gitignored. `./manage.sh run-rust-server-local` binds `HTTP_ADDR` / `WEBTRANSPORT_ADDR` from them. Vite inlines matching `VITE_GAME_*` origins for that worktree. The main checkout keeps **21100** / **31100**.

When Vite is missing, setup first tries to **symlink** `node_modules` from the main checkout (`ROOT_WORKTREE_PATH` when set, otherwise `dirname` of `git rev-parse --git-common-dir`) if that tree has Vite and `package-lock.json` matches the worktree. Otherwise it runs `npm ci` (~40s locally). Set `WORKTREE_NODE_MODULES=install` in the worktree to force `npm ci`. Do not run `npm install` in a worktree that uses a shared symlink — it mutates the main checkout's `node_modules`.

When the donor checkout has a debug build under repo-root `target/` and `Cargo.lock` matches this worktree, setup **symlinks** that `target/` from the donor (same idea as `node_modules`). The next `./manage.sh run-rust-server-local` reuses compiled dependencies and only rebuilds crates whose sources changed. Set `WORKTREE_CARGO_TARGET=local` to keep a private `target/` per worktree. Concurrent `cargo` in the donor and a linked worktree shares one target dir (Cargo file locks serialize builds).

Setup copies `.cursor/skills/spawn-lan-server` from the donor when the worktree does not already have it.

The main checkout has no `.worktree-port`. There, `npm run dev` binds **5174** on `127.0.0.1` (`strictPort`).

When working in a worktree:

- Run `bash scripts/setup-worktree.sh` from the worktree root after `git worktree add` (or rely on `.cursor/worktrees.json`). It keeps existing `.worktree-port` / `.worktree-http-port` / `.worktree-webtransport-port` files and links or installs deps when Vite is absent. Keep `npm ci` current in the main checkout so worktrees can symlink; after lockfile changes on a feature branch, setup falls back to `npm ci` in that worktree.
- Read `.worktree-port` before starting the dev server or opening the app. The URL is `http://127.0.0.1:<port>/`.
- Read `.worktree-http-port` and `.worktree-webtransport-port` before starting the Rust server. `./manage.sh run-rust-server-local` uses those ports.
- Run `npm run dev` or `vite` with no `--port` flag, so the worktree port is the one that is used.
- `/spawn-lan-server` is at `.cursor/skills/spawn-lan-server` in the worktree after setup.

## LAN HTTPS (Gamepad / phone)

Chromium only exposes the Gamepad API in a secure context. `http://127.0.0.1` counts; `http://<lan-ip>` does not. For a phone or other LAN client, start Vite with `--host 0.0.0.0` (the local `/spawn-lan-server` skill does this). That host flag turns on the in-repo self-signed listener in `dev/devHttps.ts` (needs system `openssl`). The Network URL is then `https://<lan-ip>:<port>/`. Accept the certificate warning once.

Do not add a separate HTTPS npm package for this. Cert material is written under `tmp/` (`dev-key.pem`, `dev-cert.pem`); that directory is gitignored — never commit it.

## OpenTelemetry

The browser SDK collects spans in every build. Finished spans stay in a
20-second buffer. After the player opts in, the client batches OTLP protobuf
on the reliable play input stream (WebTransport input bidi or the WebSocket
play socket — never datagrams). The game server forwards those batches to
OpenObserve with **server** credentials
(`OTEL_EXPORTER_OTLP_HTTP_ENDPOINT`, Basic auth from
`OTEL_OTEL_EXPORTER_OTLP_{USERNAME,PASSWORD}`, org in the `/api/<org>` path via
`OTEL_OTEL_EXPORTER_OTLP_ORGANIZATION`). Direct browser → OpenObserve export
is gone, so the published bundle never carries ingest credentials.

The creator share modal, guest join modal, and play-page settings each have a
**Send telemetry** checkbox. Local / worktree sessions start checked.
Production / GitHub Pages starts unchecked. Checking the box flushes the
buffered spans once a play session is connected.

`OTEL_ENABLED_FOR` is a semicolon-separated category list
(`bootstrap`, `networking`, `piece-logic`, `input`, `presentation`). Empty or
`all` enables every category. High-rate observer paints (`cursor_remote`,
`piece_remote`, `game_wire_hold_offset_drift`) use `presentation` so local
default can omit them while keeping `input` for drag/local pointer spans. Call sites always use `withSpan` / `event` / `startSpan` from
`apps/web/src/otel/` — they never branch on whether OTEL is on; the helpers no-op when
the category is filtered.

Every span carries `jigsaw.tab.id` (5-char Crockford Base32 id per document load). While
a play session is mounted, spans also carry `jigsaw.session.id`. A small
bottom-left overlay shows those ids in local/dev; it is omitted from
production / GitHub Pages builds until the About-page unlock.

Server `merge` spans record accept/reject, group members, client vs server
anchor, shift, and neighbor gap before/after the join. Server `board_gap`
spans scan the authoritative board for the worst intra-group neighbor gap
on attach, merge, release, force-release, rotate, and untangle finish, and
on ticks when that gap exceeds snap. Those server spans stay available when
a player leaves **Send telemetry** unchecked. Client `game_board_gap`
records the same measurement after welcome, merge, and (when the gap
exceeds snap) ticks.

## Telemetry (OpenObserve)

Local client and `jigsaw-gg-server` both export into the same traces stream
(`default`, org `default`). Use the `user-openobserve` MCP (`SearchSQL` with
`type: "traces"`). **SQL uses underscores, not dots:** OTLP `my.attr` → column
`my_attr` (see [`dev/otel-attrs.md`](dev/otel-attrs.md)).
`start_time` / `end_time` are **microseconds**; prefer the last 1–2 hours (or
`StreamSchema` → `doc_time_min` / `doc_time_max` when unsure).

**Search pitfalls (not obvious from the UI):**

- `StreamSchema.doc_time_max` can lag ingest. Using it as `SearchSQL`
  `end_time` will return **zero hits** for a session the OpenObserve UI still
  shows. If the user (or UI) finds spans and MCP does not, widen `end_time`
  well past `doc_time_max` (or use “now” / a generous upper bound) and retry
  before concluding the session id is wrong.
- Prefer a count / `GROUP BY` first
  (`jigsaw_session_id = '…' OR game_id = '…'`) to confirm the window, then
  aggregates (`histogram(_timestamp, '1 second')`, min/max/avg of `x`/`y`).
  Do not dump raw `cursor_local` / `cursor_remote` rows unless aggregates are
  not enough.
- Session filter: `jigsaw_session_id = '<SESSION_ID>'` on both services (add
  `OR game_id = '…'` only for server spans ingested before canonical attrs).

**Ids (from the bottom-left OTEL overlay or a bug report):**

| Overlay / URL         | Client column       | Server column                         |
| --------------------- | ------------------- | ------------------------------------- |
| Session / play `?id=` | `jigsaw_session_id` | `jigsaw_session_id` (also `game_id`)  |
| Tab                   | `jigsaw_tab_id`     | _(none — server has no tab id)_       |
| Player                | `jigsaw_player_id`  | `jigsaw_player_id` (also `player_id`) |

Every browser span also carries build stamps from the active bundle (inlined at
`vite` dev-server start / `npm run build`): `web_commit_sha` (full `HEAD`) and
`web_files_sha` (SHA-256 over sorted build inputs: `git ls-files`, untracked
non-ignored paths, and gitignored `.env` / `config.json` when present).
Uncommitted or untracked edits change `web_files_sha`. Dev: `virtual:web-build-meta`
recomputes on full page load; saving a tracked file triggers a debounced
full reload when the digest changes (no manual `npm run dev` restart). Editing
`apps/web/build/meta.ts` still restarts Vite because it is a config dependency.

**Align bundle with repo:** dev **About** page lists the same `web.commit_sha` /
`web.files_sha` as spans; locally compare with `npm run compute:web-stamps`
(repo root). If a bug report’s `web_files_sha` does not match your tree, you are
not reproducing their client build.

`service_name`: browser = `jigsaw_gg`, server = `jigsaw_gg_server`.

When interpreting traces, follow [`.cursor/rules/003-telemetry.mdc`](.cursor/rules/003-telemetry.mdc):
prefer evidence over guesses; say when confidence is low and what extra spans or
a repeat session would clarify.

### OTEL search hints

**Local session report (no MCP):** `./scripts/otel_investigate.py session <SESSION_ID>`
with optional `--mover-tab` / `--observer-tab` — pulls OpenObserve via repo `.env`,
lists tick gaps, clock regressions, and mover→server→observer pipeline join.
**Wall / export time:** `otel_investigate.py` prefers OTLP **`start_time`** (when the
span was created in the tab) for timelines and tick gaps. OpenObserve **`_timestamp`**
is **ingest / index** time and can lag **`start_time`** by seconds on a background
observer tab (browser `BatchSpanProcessor` ~1s batch + throttled timers). A window
that looks empty by ingest time can still mean **delayed export**, not zero ticks.
**Overlay band (mover 10–20 s):** `--overlay-s 10-20` maps mover envelope
`jigsaw_session_elapsed_ms` on `tick_ingress` to a **wall window**, compares observer
**event vs ingest** counts, and prints a diagnosis (`OBSERVER_LATE_JOIN`,
`OBSERVER_TICK_STARVATION`, `OBSERVER_EXPORT_BACKLOG`, `OBSERVER_NOT_IN_PLAY`, etc.).
Optional `--overlay-tab`.
**Wall filter:** `--wall-s 18-22` filters on **event** wall time (not overlay clock).
Subcommands: `join`, `timeline`, `coords`, `tick-gaps`, `pull`.
Server join needs `jigsaw-gg-server` spans with `jigsaw_session_id` (local server
OTEL on with repo `.env`).

**Dev `tmp/browser.log`:** Vite `browserLogPlugin` appends hooked `console.*` from
each dev tab (`:port` prefix). Unfocused play logs `otel.diag` lines
(`tick_rx`, `export_pulse`, `flush_ok` / `flush_fail`) via `fetch` with
`keepalive` — use this to verify the unfocused window still runs JS and attempts
OTLP flush even when OpenObserve looks empty. `rg 'otel\\.diag' tmp/browser.log`

**Investigation order:** (1) `COUNT(*)` / `GROUP BY jigsaw_tab_id` for the
session window — fix `end_time` if zero rows; (2) `DISTINCT web_files_sha` on
any client span; (3) map `jigsaw_tab_id` → `jigsaw_player_id` (step 3 below);
(4) symptom query on the **observer** tab unless the bug is local-only input.

**Time bounds:** `_timestamp`, `start_time`, and `end_time` in MCP queries are
**microseconds** since epoch (`Date.now() * 1000` from JS). Anchor a tight
window on mover `piece_drag_start` / `piece_drag_end` `_timestamp`s, then add
slack for observer presentation lag.

**Cross-service filter** (canonical `jigsaw.session.id`; see [`dev/otel-attrs.md`](dev/otel-attrs.md)):

```sql
WHERE jigsaw_session_id = '<SESSION_ID>'
   OR game_id = '<SESSION_ID>'
```

(`game_id` / `player_id` on server are legacy duplicates of `jigsaw.session.id` / `jigsaw.player.id`.)

**Stamps on a session** (which tabs saw which bundle):

```sql
SELECT DISTINCT jigsaw_tab_id, web_commit_sha, web_files_sha
FROM "default"
WHERE jigsaw_session_id = '<SESSION_ID>'
  AND web_files_sha IS NOT NULL
  AND web_files_sha != ''
```

**Observer remote piece** (`operation_name = 'piece_remote'`, ~20 Hz on observer
only). SQL column names follow event fields; if a name 404s, check
`StreamSchema` (camelCase fields often land as lowercase, e.g. `gapPx` →
`gappx`):

```sql
SELECT
  histogram(_timestamp, '1 second') AS t,
  max(gappx) AS max_gap,
  min(gappx) AS min_gap,
  any(presentationphase) AS phase,
  any(pieceid) AS piece
FROM "default"
WHERE jigsaw_session_id = '<SESSION_ID>'
  AND jigsaw_tab_id = '<OBSERVER_TAB_ID>'
  AND operation_name = 'piece_remote'
  AND _timestamp BETWEEN <DRAG_START_US> AND <DRAG_END_US>
GROUP BY t
ORDER BY t ASC
```

Flat `max_gap` with `presentationphase = 'settling'` for seconds after mover
`piece_drag_end` → presentation smoother / wire handoff stall (compare `restx` /
`resty` to painted `x`/`y` on the same rows).

While `presentationphase = 'holding'`, `gluegappx` on `piece_remote` should stay
near **0** (piece glued to cursor + frozen offset). Spikes →
`game_presentation_glue_break`; wire reorder during hold →
`game_wire_cursor_jump_rejected` (includes `jumpPx`, `paintedX`/`Y`, `wireX`/`Y`,
`presentationPhase`) / `game_wire_cursor_tracking_resync` (smoother reset while
`tracking`) / `game_presentation_cursor_stuck` (painted flat, wire moved) /
`game_wire_hold_offset_drift` (category `presentation`).
Toggle `game_debug_wire_tracks` when using the dev **Wire tracks (1s)** overlay
(records post-ingress wire — same filter as presentation). Spike samples dropped
on the tick → `game_wire_cursor_tick_rejected` (`networking`). Stale glitch
traffic on the board stream →
`game_tick_stale`, `game_tick_board_regressed`, `game_tick_piece_rev_stale`
(category `networking`). Mover release is correlated via `game_release_send`
(`lastworldtickid`, `lastboardrev`). Server `move_held` spans carry `accepted`
(false = client sent motion after hold ended).

**Presentation phase edges** (sparse, good for hold/release boundaries):

```sql
SELECT _timestamp, phase, gappx, remoteplayerid
FROM "default"
WHERE jigsaw_session_id = '<SESSION_ID>'
  AND operation_name = 'game_presentation_phase'
ORDER BY _timestamp ASC
```

**Release handshake (category `presentation`):**

| `operation_name`                    | When                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `game_presentation_release_tick`    | First tick after remote hold clears (rest anchor + `presentationPhase`)       |
| `game_presentation_phase`           | `settling_start`, `settling_complete`, `grab_committed` (`phase` column)      |
| `game_presentation_piece_pose_jump` | Painted remote anchor moved ≥2.5px between samples (phase + rest gap on span) |

Local helper: `./scripts/otel_investigate.py release <SESSION_ID> --observer-tab <TAB>` anchors on the server `release` span and prints `piece_remote` steps, phase rows, and `piece_pose_jump` hits in a ±800ms window.

**Remote cursor vs wire target** (observer, same throttle as `piece_remote`):

```sql
SELECT _timestamp, x, y, targetx, targety, remoteplayerid
FROM "default"
WHERE jigsaw_session_id = '<SESSION_ID>'
  AND jigsaw_tab_id = '<OBSERVER_TAB_ID>'
  AND operation_name = 'cursor_remote'
  AND _timestamp BETWEEN <T0> AND <T1>
ORDER BY _timestamp ASC
```

Sane `targetx`/`targety` with jumping `x`/`y` → smoother presentation, not bad
server poses. Mover tab should show `cursor_local` in the same interval; gaps
in `cursor_local` with continuing `cursor_remote` are off-board / leave-window
windows.

| Symptom (observer)                       | What to compare                                                                                     |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Piece frozen mid-drag                    | Mover `cursor_local` + server `move_held` vs observer `piece_remote` `gappx` during `holding`       |
| Piece short of destination after release | `settling` + high flat `gappx`; `restx`/`resty` vs final server `release` / tick rest               |
| Teleport on new drag                     | New `game_presentation_phase` `holding` while prior `settling` still shows large `gappx`            |
| Cursor flies to corner                   | Mover `cursor_local` negative or huge `y` near `piece_drag_end`; observer `cursor_remote` `target*` |

**Categories:** remote piece/cursor spans need `presentation` in
`OTEL_ENABLED_FOR` (local default often includes `input` only; add
`presentation` when debugging observer paints under glitch).

**1. Client spans for a session (all tabs):**

```sql
SELECT _timestamp, operation_name, jigsaw_tab_id, jigsaw_transport,
       jigsaw_player_id, pieceid, granted, denied
FROM "default"
WHERE jigsaw_session_id = '<SESSION_ID>'
ORDER BY _timestamp ASC
```

**2. One tab only:** add `AND jigsaw_tab_id = '<TAB_ID>'`. Useful operations:
`piece_drag_start` / `piece_drag_end`, `game_claim_send` / `game_claim_result`,
`game_play_connect`, `game_play_welcome`, `game_presence`.

Cursor path (category `input`, ~20 Hz max): mover tab emits `cursor_local`
(`x`/`y` human pointer). Observer tab emits `cursor_remote` (`x`/`y` after
presentation smoother, `targetX`/`targetY` delayed chase point from
`MousePathSmoother`, `remotePlayerId`). A sane `target*` with wild `x`/`y`
points at the smoother, not the wire. Compare the same wall-clock window
across both `jigsaw_tab_id`s; stationary mover gaps (no `cursor_local`) with
continuing `cursor_remote` are the usual bounce/lag windows.

Observer tab also emits `piece_remote` (~20 Hz, same throttle as
`cursor_remote`): painted hold **anchor** `x`/`y`, authoritative resting
`restX`/`restY`, overlay `gapPx`, `presentationPhase`
(`holding` / `settling` / `tracking`), plus `cursorX`/`cursorY` and
`offsetX`/`offsetY`. Large `gapPx` on release pinpoints piece snap vs
smoothed cursor.

**3. Map tab → player_id** (needed for server queries):

```sql
SELECT jigsaw_tab_id, jigsaw_player_id, operation_name
FROM "default"
WHERE jigsaw_session_id = '<SESSION_ID>'
  AND jigsaw_player_id IS NOT NULL
  AND jigsaw_player_id != ''
```

Prefer rows like `game_session_live`, `game_world_ready`, or `game_join`.

**4. Related server spans** (same game; optional player filter):

```sql
SELECT _timestamp, operation_name, game_id, player_id
FROM "default"
WHERE service_name = 'jigsaw_gg_server'
  AND game_id = '<SESSION_ID>'
ORDER BY _timestamp ASC
```

Narrow with `AND player_id = '<PLAYER_ID>'` from step 3. Typical names:
`claim`, `release`, `move_held`, `client_envelope`, `rpc_game_session`,
`rpc_unary`.

**5. Side-by-side window:** take mover `piece_drag_start`…`piece_drag_end`
`_timestamp`s from the client query, then re-run the server query with
`_timestamp` between those bounds (and a little slack). Compare claim/move_held
on the server with what the observer tab did or did not emit.

`GetLatestTraces` can list recent traces, but for session/tab filters prefer
`SearchSQL` as above.

## Protocol contract (client ↔ server)

`proto/game.proto` is the source of truth for play-stream semantics (shared by
`apps/server` prost build and `./scripts/gen-proto.sh`). When the server does
something the client did not expect — or the reverse — **document the intended
behavior in that proto** (message/field comments), then align the
implementation to the comment. Prefer fixing the side that violates the
contract; the server is easy to change. Do not paper over ambiguity with a
client-only workaround that leaves the wire meaning unclear.

Motion (`MotionSample`) is the usual hotspot: `absolute` / relative quanta,
`hide` vs clearing a hold, and Tick `holdings` vs `PlayerPose.held`. Read those
comments before changing drag/cursor sync. Until the server trajectory honors
`absolute=false` deltas, client cursor uplink keeps `absoluteEveryMs: 0` (all
absolute knots) so remotes do not teleport near the origin between absolute
samples.

## Game server

Lobby unaries (JSON or protobuf) on the HTTP port, e.g. `POST /v1/game/create`, `/v1/game/join`, `GET /v1/game/{id}`. Play: client owns WT/WS **bases** (scheme/host/port); `JoinGame` returns **path+query only** (`PlayEndpoints.webtransport_path` / `websocket_path`, e.g. `/game?…`). Client resolves those against its bases, then opens length-prefixed `StreamFrame`s on WT (two bidi streams) or WS (multiplexed). Server may change the path; it must not send another hostname/port. The Grok Build embedded browser fails the WebTransport certificate check and falls back to WebSocket; that fallback is expected and does not need troubleshooting.

Client config (local `.env` or Pages variables):

- `VITE_GAME_HTTP_URL` — lobby base (`http://127.0.0.1:21100` locally)
- `VITE_GAME_WEBTRANSPORT_URL` / `VITE_GAME_WEBSOCKET_URL` — play + relay origins (scheme/host/port). Relay probe appends `/relay` and `/ws`.

Edit protos under `proto/`, then `./manage.sh gen-proto` (or `npm run gen:proto`) to refresh `apps/web/src/network/gen/*_pb.ts`; `cargo build` in `apps/server` picks up the same files via `build.rs`.

A worktree may copy `.env` from the main checkout via `scripts/setup-worktree.sh`. Setup then rewrites the local `VITE_GAME_*` URLs to this worktree's `.worktree-http-port` / `.worktree-webtransport-port`. Point `VITE_GAME_*` at a running local server (`./manage.sh run-rust-server-local` or `docker compose up`; client fallbacks are `127.0.0.1:21100` / `:31100` when unset). Server runtime details: [apps/server/README.md](apps/server/README.md).

## Puzzle sessions

The web invite path is `/play/?id=<id>` (a real `play/index.html` on Pages so Telegram and other crawlers get HTTP 200 and can read OG tags). Legacy `/play/<id>` redirects there. New session, tab, and player ids are 5-character Crockford Base32 strings; older 26-character ULID-like ids, 21-character NanoIDs, and UUID session ids still resolve. The host calls `CreateGame` with that id before navigating; every client (including the host) `JoinGame`s and opens play streams.

Setup is also cached under `jigsaw-session:<id>` (and world under `jigsaw-world:…`) with a **24h inactivity** TTL. Server memory TTL matches. Cache is not a substitute for Create/Join.

Outer piece edges stay on the image rectangle. Inner edges are the seeded cuts. Load the puzzle image with a plain `Image()` and leave `crossOrigin` unset, or some hosts refuse the request and the picture never appears.

## Telegram Mini App

The site root `https://jigsaw-gg.github.io/` is the Mini App URL in BotFather. Bot username `Jigsaw_GG_Bot`, short name `tg_miniapp`, title `Jigsaw GG`. Deep links:

```text
https://t.me/Jigsaw_GG_Bot/tg_miniapp?startapp=<session-id>
```

Telegram opens the Mini App and injects `start_param` (also available as `tgWebAppStartParam`). The React app reads that, normalizes it, and routes to `/play/?id=…`. No bot backend (webhooks / long polling) is required for launch or invite routing; the game server carries play traffic.

Identity is hardcoded as a fallback, overridable locally via `config.json` (`telegram_bot_username`, `telegram_mini_app_short_name`, `telegram_mini_app_title`) and flagged to move to `.env` / CI (`VITE_TELEGRAM_BOT_USERNAME`, `VITE_TELEGRAM_MINI_APP_SHORT_NAME`, `VITE_TELEGRAM_MINI_APP_TITLE`).

Web invites stay on GitHub Pages for link previews. The play page also shows a copyable Telegram deep link. About shows Mini App debug fields.

## GitHub Pages

`base` in `apps/web/vite.config.ts` stays `/`. Production build output is `apps/web/dist/`. `/` `index.html` includes a static English render of the New puzzle page so crawlers can read the same headings, form labels, and default preview image; React then mounts with `createRoot` and takes over. The build copies the empty-shell `index.html` to `404.html` so `/network` and other SPA paths survive a refresh, and duplicates it under `play/index.html`, `about/index.html`, and `cuts/index.html` so `/play/?id=…`, `/about`, and `/cuts` are real files (200 for crawlers / Telegram). `/cuts` renders only while dev mode is on (local `vite`, or the About-page unlock on a Pages build); otherwise it redirects home and the nav link is omitted. `/` is the new-puzzle form, and `/puzzles` redirects there. CI uploads `apps/web/dist` (no Rust build).

Set repository `VITE_GAME_*` variables for production; unset vars fall back to `127.0.0.1` in the client bundle.

If `actions/deploy-pages` returns 404, turn Pages on in the repository settings and set the source to GitHub Actions. The workflow cannot enable Pages itself.
