# World sync profiles (`repaired` vs `relay`)

The game server and web client must use the **same** downlink motion policy. The authoritative choice is made when the server process starts and is advertised to every player in the play-stream **Welcome** (`game.v1.WorldSyncProfile`). See [`proto/game.proto`](../proto/game.proto) for wire comments.

| Profile      | Value                  | Role                                                                                                                                      |
| ------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **repaired** | `repaired` (default)   | Product path: server integrates mover samples, parks stale ingress, observers chase with a configurable delay.                            |
| **relay**    | `relay` or alias `raw` | Diagnostic / low-latency path: server rebroadcasts the **last** cursor and held `MotionSample` per player with no trajectory integration. |

Production-style play should stay on **repaired**. Use **relay** when you want wire poses closer to mover input (latency experiments, comparing against repaired smoothing, or debugging observer glitches).

## How server and client stay aligned

```mermaid
flowchart LR
  subgraph config [Local config]
    CJ["repo-root config.json"]
    ENV["WORLD_SYNC_PROFILE / VITE_WORLD_SYNC_PROFILE"]
  end
  subgraph server [jigsaw-gg-server]
    SP[SyncProfile at startup]
    W[Welcome.sync_profile + tick_hz + presentation_delay_ms]
  end
  subgraph client [Web bundle]
    V[Vite define VITE_WORLD_SYNC_PROFILE]
    R[RemoteSyncDriver from Welcome]
  end
  CJ --> SP
  ENV --> SP
  CJ --> V
  ENV --> V
  SP --> W
  W --> R
  V -. preference hint .-> R
```

- **Server** parses the profile once at boot (`apps/server/src/game/sync_profile.rs`) and applies it to every room in that process.
- **Welcome** carries `sync_profile`, `tick_hz`, and `presentation_delay_ms`. Clients **must** follow Welcome, not only the local bundle preference.
- If the bundle preference disagrees with Welcome (common when only the server was restarted), the client still uses Welcome and may emit OTEL `game_sync_profile_mismatch` in dev.

Implementation map:

| Layer                           | repaired                                                                              | relay                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Server motion                   | [`Trajectory`][motion] integrate + parking                                            | Last sample in `relay_cursor` / `relay_held`                                           |
| Server tick rate                | 10 Hz board (100 ms) + pose push on sample change (min 20 ms)                         | 20 Hz (50 ms) + optional extra pose-only ticks on sample change                        |
| Welcome `presentation_delay_ms` | `PRESENTATION_DELAY_MS` (default **100**)                                             | **0**                                                                                  |
| Client driver                   | [`RepairedRemoteSyncDriver`][sync-driver] → [`applyRemoteTickMaps`][remote-from-tick] | [`RelayRemoteSyncDriver`][sync-driver] → [`applyRelayRemoteTickMaps`][relay-from-tick] |

[motion]: ../apps/server/src/game/motion/integrate.rs
[sync-driver]: ../apps/web/src/world/remoteSync/driver.ts
[remote-from-tick]: ../apps/web/src/world/remoteFromTick/index.ts
[relay-from-tick]: ../apps/web/src/world/remoteSync/relayFromTick.ts

---

## `repaired` (default)

### Server behavior

- **Ingress:** Cursor and `MoveHeld` samples are pushed into per-player trajectories (`push_sample`). Relative vs absolute semantics follow [`MotionSample`](../proto/game.proto) comments; gaps are blended on the server.
- **Ticks:** Before each tick, the sim advances trajectories (`advance_room_motion`). Downlink poses come from `broadcast_sample` at server time.
- **Parking:** If mover ingress is older than ~**220 ms** (`MOTION_INGRESS_STALE_MS`), broadcast poses park between the last knot and the integrated pose. `PlayerPose.cursor_motion_stale` / `held_motion_stale` tell observers to stop forward chase even when ticks still arrive.
- **Rate:** **10 Hz** board ticks. Integration (`advance_room_motion`) stays on that timer. When network glitch is off, a cursor or held sample also pushes a pose-only tick, at most every **20 ms**, so observers are not waiting for the board edge. On WebTransport, live poses are sparse numbered `PoseFanout` datagrams (an empty keepalive rides the board timer). WebSocket keeps those poses on the tick. Periodic **PoseSnapshot** on the reliable world stream (~1 Hz at 10 Hz ticks).
- **Welcome:** `presentation_delay_ms` = server `PRESENTATION_DELAY_MS` (CLI/env, default **100** ms). Observers use this for remote cursor/held presentation smoothing.

### Client behavior

- Uses the full repaired presentation pipeline (holding / settling / tracking phases, wire jump rejection, glue to cursor, etc.).
- Remote paint lags wire targets by roughly `Welcome.presentation_delay_ms` by design.

### Strengths

- Smoother remotes under jitter, reorder, and brief uplink gaps.
- Explicit stale-motion flags for observers when the mover stops sending samples.
- Matches the main product UX and OTEL “presentation” investigations documented in [`AGENTS.md`](../AGENTS.md).

### Limitations

- Higher observer lag than relay (delay + server integration).
- Server does more work per player (trajectory state and parking).
- Tuning `PRESENTATION_DELAY_MS` affects all repaired sessions on that server process.

---

## `relay`

### Server behavior

- **Ingress:** Each cursor / held update overwrites `relay_cursor` / `relay_held` with the latest `MotionSample` — no `Trajectory` integration between knots.
- **Ticks:** **20 Hz** timer ticks. When **network glitch is disabled**, extra **pose-only** ticks may fire when samples change (minimum **20 ms** between pushes) so observers see motion between 50 ms timer edges.
- **Downlink:** `cursor_motion_stale` and `held_motion_stale` are always **false**; poses are the last sample or `hide`. WebTransport still numbers those poses as sparse `PoseFanout` datagrams.
- **Welcome:** `presentation_delay_ms` = **0** (clients apply their own light relay smoothing).
- **Release:** On relay, committed resting pieces record `last_commit_player_id` so other clients can reconcile board updates ([`relayBoardGuard`](../apps/web/src/play/relayBoardGuard.ts) on the web client).

### Client behavior

- Applies wire cursor/held poses with minimal ingress gating ([`relayFromTick.ts`](../apps/web/src/world/remoteSync/relayFromTick.ts)).
- Still runs a **short** inter-tick cursor smoother (~90 ms chase, snap on large gaps) so motion is not literally stair-stepped at 20 Hz — see constants in [`driver.ts`](../apps/web/src/world/remoteSync/driver.ts).
- Skips repaired-only presentation hooks (`usesRepairedPresentation = false`).
- Board application uses relay-specific guards so local release poses are not overwritten by slightly stale wirerevs.

### Strengths

- Lower end-to-end latency for remote cursor and held anchors.
- Useful baseline when debugging whether glitches come from server repair vs client presentation.
- Faster tick stream simplifies “what did the server last see?” comparisons.

### Limitations

- No trajectory integration or parking. A lost pose datagram is not replayed; `GetMissingUpdates` on the reliable world stream returns the current pose of players still stale, so the gap shows up as a jump to that pose rather than the missed knots.
- Relative uplink samples are not integrated server-side — behavior depends on what the mover last sent absolutely.
- Extra pose pushes are **off** on both profiles while [network glitch](../apps/server/README.md#network-glitch-local-lag-testing) impairment is enabled (`relay_extra_pose_ticks = false` when glitch is on).
- Relay board/commit semantics differ from repaired; do not mix profiles across tabs in the same playtest without expecting inconsistent UX.
- Not the default for GitHub Pages production bundles unless you configure both server and client builds explicitly.

---

## Configuration

`config.json` lives at the **repo root**. It is **gitignored** (local / worktree only); `scripts/setup-worktree.sh` can copy it from the main checkout. Invalid JSON is ignored; empty or missing `world_sync_profile` falls through to defaults.

### Shared `config.json` (recommended for local dev)

Use one field so Vite and the Rust server pick up the same value without duplicating env vars:

```json
{
  "world_sync_profile": "repaired"
}
```

For relay:

```json
{
  "world_sync_profile": "relay"
}
```

Alias: `"raw"` is accepted anywhere the server or client parses the string (same as `relay`).

### Precedence

**Server** (`apps/server/src/config.rs`):

1. **`WORLD_SYNC_PROFILE` env set** → use that value (from env / CLI).
2. Else **`config.json`** → `world_sync_profile` (repo root, then `cwd/config.json`).
3. Else default **`repaired`**.

**Web client** (resolved at **Vite config load** into `import.meta.env.VITE_WORLD_SYNC_PROFILE`):

1. `VITE_WORLD_SYNC_PROFILE`
2. `WORLD_SYNC_PROFILE`
3. Same keys from repo-root `.env` (via `loadEnv`)
4. `config.json` → `world_sync_profile`
5. Default **`repaired`**

Saving `config.json` during `npm run dev` triggers a **dev server restart** so `define` values refresh ([`viteConfigJsonRestartPlugin.ts`](../apps/web/build/viteConfigJsonRestartPlugin.ts)). Restart **`./manage.sh run-rust-server-local`** after changing server profile when not using env override.

### Environment overrides (examples)

Repo-root `.env`:

```bash
# Server only (overrides config.json when set)
WORLD_SYNC_PROFILE=relay

# Client bundle (dev/build)
VITE_WORLD_SYNC_PROFILE=relay
```

**Repaired-only server tuning** (independent of profile name):

```bash
PRESENTATION_DELAY_MS=100
```

This value is ignored for Welcome when the active profile is **relay** (Welcome always reports `0`).

### Docker / production

- Set **`WORLD_SYNC_PROFILE`** on the server container or process.
- Set **`VITE_WORLD_SYNC_PROFILE`** in the environment used for `npm run build` if the deployed client should expect relay (Pages CI variables). Unset client var + repaired server is the usual production shape.
- Mismatched server vs client builds do not break the connection: Welcome wins — but observers will follow the **server** profile while OTEL may record a mismatch.

---

## Datagram gaps

Both profiles send live poses as `PoseFanout` datagrams on WebTransport. `packet_id` starts at 1 when the player attaches. Each datagram lists only players whose cursor or held sample changed, and the room timer also sends an empty datagram so a later packet can reveal a hole. The client sends `GetMissingUpdates` on the reliable world stream (the QUIC world stream, or the same WebSocket that carries play). The reply is `MissingUpdates` on that stream: the current pose of players whose newest update is still one of the missing ids, omitting players a later received datagram already replaced. WebSocket keeps the live poses themselves on the reliable tick, so it does not watch datagram holes.

## Quick local setup

1. Create or edit **`config.json`** at the repo root with `"world_sync_profile": "repaired"` or `"relay"`.
2. Ensure **`WORLD_SYNC_PROFILE` / `VITE_WORLD_SYNC_PROFILE` are unset** in `.env` if you want `config.json` to win on the server (env, if present, overrides `config.json` on the server).
3. **`npm run dev`** (restarts automatically when `config.json` changes).
4. **`./manage.sh run-rust-server-local`** after server-side changes.
5. Join the same game from two tabs; check Welcome-driven behavior (tick rate feel, remote cursor lag). In dev with OTEL networking enabled, look for `game_sync_profile_mismatch` if the bundle and server disagree.

---

## Related references

- Wire enum and Welcome fields: [`proto/game.proto`](../proto/game.proto) (`WorldSyncProfile`, `Welcome.presentation_delay_ms`).
- Server profile parsing: [`apps/server/src/game/sync_profile.rs`](../apps/server/src/game/sync_profile.rs).
- Client preference + Welcome mapping: [`apps/web/src/world/syncProfile.ts`](../apps/web/src/world/syncProfile.ts).
- Network glitch (disables relay extra pose ticks): [`apps/server/README.md`](../apps/server/README.md#network-glitch-local-lag-testing).
