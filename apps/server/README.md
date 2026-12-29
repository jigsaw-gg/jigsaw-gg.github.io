# jigsaw-gg-server

WebTransport + WebSocket game sync in Rust. Lives in the **jigsaw-gg monorepo** at `apps/server/`.

- Agent / contributor guide: [`../../AGENTS.md`](../../AGENTS.md)
- Monorepo overview: [`../../README.md`](../../README.md)

## Architecture

**Transports** are opaque pipes (bytes in / bytes out) or length-prefixed `game.v1` play streams:

| Transport               | Role                     |
| ----------------------- | ------------------------ |
| **WebTransport** (QUIC) | Primary low-latency pipe |
| **WebSocket**           | TCP fallback pipe        |

**Protos** define application RPCs and framed play messages:

| Proto                                          | RPCs                                                  |
| ---------------------------------------------- | ----------------------------------------------------- |
| [`proto/game.proto`](../../proto/game.proto)   | `GameSession` lobby + `GameSync.Play` / `StreamFrame` |
| [`proto/relay.proto`](../../proto/relay.proto) | `RelayControl.Ping` only                              |

Unary RPCs are on **HTTP `:21100`** (browser). Play frames ride WebTransport `/game` or WebSocket `/game` (length-prefixed `StreamFrame`). Opaque peer relay uses `/ws` and `/relay` on the same ports.

## Ports

| Port    | Proto | Service                         |
| ------- | ----- | ------------------------------- |
| `21100` | TCP   | HTTP RPCs + WebSocket transport |
| `31100` | UDP   | WebTransport (QUIC)             |

The Vite client uses `VITE_GAME_HTTP_URL`, `VITE_GAME_WEBSOCKET_URL`, and `VITE_GAME_WEBTRANSPORT_URL` (defaults `http://127.0.0.1:21100`, `ws://127.0.0.1:21100`, `https://127.0.0.1:31100`).

## Quick start (Docker Compose)

From the **monorepo root** (not `apps/server/`):

```bash
docker compose up --build
```

Uses optional repo-root **`.docker.env`**, `apps/server/certs/`, and the same ports as `./manage.sh run-rust-server-local`.

Compose builds the server with the workspace **`fast`** profile (see root `Cargo.toml`) and BuildKit cache mounts so dependency layers survive `src/` edits. For an optimized image: `CARGO_PROFILE=release docker compose build`.

On Docker Desktop (macOS/Windows), published **UDP** ports can be unreliable from the host; TCP/WebSocket work normally. Prefer `cargo run` for local WebTransport bring-up.

Endpoints:

- `ws://127.0.0.1:21100/ws` — WebSocket opaque relay
- `https://127.0.0.1:31100/relay` — WebTransport opaque relay (self-signed cert in `certs/`)
- `http://127.0.0.1:21100/` — browser unary RPCs (`GameSession` + `Ping`)

Health check: `GET http://127.0.0.1:21100/healthz`

Build metadata (for About page): `GET http://127.0.0.1:21100/v1/build` → JSON `{ "commit", "log" }` from `BUILD_COMMIT` and `BUILD_COMMIT_LOG` (Docker build args or runtime env; `./manage.sh run-rust-server-local` plants git when unset).

## Local cargo run

From the **monorepo root** (preferred):

```bash
./manage.sh run-rust-server-local
```

Loads `.env`, optional `apps/server/.local.env`, and mkcert paths under `apps/server/certs/`.

Direct Cargo (same manifest):

```bash
cargo run --manifest-path apps/server/Cargo.toml --profile fast
```

Use `--release` when you need a fully optimized binary; during active development `fast` matches the default Docker compose profile.

Useful env vars / flags: `HTTP_ADDR`, `WEBTRANSPORT_ADDR`, `PUBLIC_HOST`, `CERT_DIR`, `CERT_FILE`, `KEY_FILE`, `DEFAULT_ROOM`, `JIGSAW_GG_SERVER_DATA_PATH` (image-analysis cache, default `tmp/image-palette`), `ADAPTIVE_BACKGROUND_BLOCK_SIZE` (default `32`), `RUST_LOG`.

### Network glitch (local lag testing)

In-process impairment. Nothing touches the socket, QUIC, or TCP stack.

**Latency** (`NETWORK_GLITCH_LATENCY_MS` ± `NETWORK_GLITCH_LATENCY_JITTER_MS`) is one sampled delay per packet, measured from when that packet is received or enqueued. The socket read loop does not sleep, so a later packet is not held behind an earlier packet's timer. Delivery time is `arrival + uniform(latency ± jitter)` (floored at 0). At 10 ticks/s with an 80 ms mean, tick 1 sent at 0.0 s leaves at 0.08 s, tick 2 sent at 0.1 s leaves at about 0.18–0.205 s, and so on. Jitter can reorder two packets only when the gap between them is smaller than the jitter window. Equal deadlines keep enqueue order.

- Lobby HTTP (`/v1/game/*`, `/v1/relay/ping`, `/v1/build`, and the Connect-style aliases): one sampled delay before the handler, another before the response is written. Each request is its own task. A call is not dropped and is not answered twice.
- WebSocket `/game` and `/ws`, and WebTransport `/game` and `/relay` (reliable QUIC streams and datagrams, both directions): the same per-packet stamp. Producers are not blocked while a frame waits.

`/healthz`, the `/game` Welcome frame, and WebSocket ping/pong are not delayed.

**Drop** (`NETWORK_GLITCH_DROP_PERCENT`) applies only to WebTransport datagrams (play pointer/held motion, and relay datagrams). A rolled drop discards that datagram and continues. Reliable QUIC streams, WebSocket, and HTTP ignore it: a lost segment is retransmitted, and the failure a peer can see is a stall that ends in connection reset or timeout. This server does not synthesize that reset.

**Duplicate** (`NETWORK_GLITCH_DUP_PERCENT`) still applies to WebSocket and WebTransport payloads (a second copy after another one-way delay). HTTP responses are not duplicated.

| Env                                | Default    | Meaning                                                                                                                        |
| ---------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `NETWORK_GLITCH_LATENCY_MS`        | `0`        | Mean one-way delay (ms) on HTTP, WebSocket, and WebTransport                                                                   |
| `NETWORK_GLITCH_LATENCY_JITTER_MS` | `0`        | ± uniform jitter around the mean (ms), sampled independently per packet                                                        |
| `NETWORK_GLITCH_DROP_PERCENT`      | `0`        | WebTransport datagrams only. Drop chance 0–100. Reliable streams, WebSocket, and HTTP never drop                               |
| `NETWORK_GLITCH_DUP_PERCENT`       | `0`        | WebSocket and WebTransport only. Duplicate chance 0–100 (second send after another delay)                                      |
| `PRESENTATION_DELAY_MS`            | `100`      | Remote cursor/held lag in `Welcome` for client smoothers (`repaired` profile only)                                             |
| `WORLD_SYNC_PROFILE`               | `repaired` | Downlink motion policy: `repaired` or `relay` (`raw`) — see [`docs/world-sync-profiles.md`](../../docs/world-sync-profiles.md) |

`./manage.sh run-rust-server-local` loads repo-root `.env` and optional `apps/server/.local.env`, so you can keep glitch knobs in `.local.env`.

## Transports (opaque pipes)

### WebSocket

Connect to `/ws?room=default&client_id=<optional>`. Binary (or text) frames are relayed as-is to other peers in the room.

### WebTransport

Connect to `/relay?room=default&client_id=<optional>`. Datagrams and uni/bi streams carry arbitrary payloads. Outbound fan-out prefers datagrams.

## Browser HTTP API (`:21100`)

Unary RPCs for browsers. `POST` with JSON (`Content-Type: application/json`, camelCase) or protobuf (`application/proto`).

| Method path                            | Alias                                         |
| -------------------------------------- | --------------------------------------------- |
| `POST /game.v1.GameSession/CreateGame` | `POST /v1/game/create`                        |
| `POST /game.v1.GameSession/GetGame`    | `POST /v1/game/get`, `GET /v1/game/{game_id}` |
| `POST /game.v1.GameSession/JoinGame`   | `POST /v1/game/join`                          |
| `POST /game.v1.GameSession/LeaveGame`  | `POST /v1/game/leave`                         |
| `POST /game.v1.GameSession/SaveGame`   | `POST /v1/game/save`                          |
| `POST /game.v1.ImagePalette/AnalyzeImage` | `POST /v1/image/analyze`                   |
| `POST /game.v1.ImagePalette/AnalyzeAdaptiveBackground` | `POST /v1/image/adaptive-background` |
| `POST /relay.v1.RelayControl/Ping`     | `POST /v1/relay/ping`                         |

Play stays on WS `/game` or WT `/game` (not these unary paths).

`AnalyzeImage` takes `{ "imageUrl" }` and returns `{ "sampledHex", "contrastHex" }` (`#rrggbb`). `sampledHex` is the mean of the outer band of the picture. `contrastHex` is a muted solid on the other side of mid-gray, for a table behind that picture. The JSON is written under `JIGSAW_GG_SERVER_DATA_PATH` (one file per URL) and reused. Concurrent calls for the same URL wait for the download already in progress. A failed analysis is not cached.

`AnalyzeAdaptiveBackground` takes `{ "imageUrl", "imageWidth", "imageHeight" }` (`pieceCount` and `seed` are ignored) and returns the image averaged onto a block grid. Blocks are `ADAPTIVE_BACKGROUND_BLOCK_SIZE` pixels on a side (default 32). The client rebuilds the cut and paints per-piece halos from that grid. Cache files live in `JIGSAW_GG_SERVER_DATA_PATH/adaptive`.

Example:

```bash
curl -s http://127.0.0.1:21100/v1/relay/ping -H 'content-type: application/json' -d '{"nonce":"hi"}'
curl -s http://127.0.0.1:21100/game.v1.GameSession/CreateGame \
  -H 'content-type: application/json' \
  -d '{"creatorPlayerId":"p1","setup":{"imageUrl":"https://example/x.jpg","imageWidth":1024,"imageHeight":768,"pieceCount":100,"seed":1}}'
```

Add `"rotationEnabled": true` to `setup` to deal every piece a random quarter turn and let players turn the groups they hold (`RotateHeld` on the play stream). It defaults to `false`.

## Play transports

JoinGame returns **path + query only** (`webtransportPath` / `websocketPath`); the client resolves them against its own WT/WS base URLs:

- WebTransport `/game?game_id=…&player_id=…` — two reliable QUIC bidi streams (input + world) plus numbered `PoseFanout` datagrams for live poses. A hole is repaired with `GetMissingUpdates` on the reliable world stream (current poses of players still stale, not a replay). WebSocket carries that same request on its play socket.
- WebSocket `/game?game_id=…&player_id=…` — single multiplexed pipe (cursor and held motion stay on that socket)
- Observer JoinGame (`observer: true`) returns the same paths with `observer=1`. That attach receives ticks and presence, stays off the player list, and the server ignores pointer and board input until a later JoinGame as a player.

Games live in process memory with a **24h inactivity TTL**.

## Diagram

```text
  TRANSPORTS (pipes)              RPC / FRAMES (protos)
  ─────────────────               ─────────────────────
  WebSocket /ws  ──┐
  WebTransport     ├── Hub ──── opaque peer broadcast
  /relay       ────┘

  HTTP :21100  ──── GameSession + Ping

  WT /game  ─────── length-prefixed StreamFrame (game.v1)
  WS /game  ─────── length-prefixed StreamFrame (game.v1)
```

Self-signed TLS material for WebTransport is generated on first boot into `CERT_DIR` (default `./certs`).
