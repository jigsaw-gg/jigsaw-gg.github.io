#!/usr/bin/env bash
# Runs once in a new git worktree. cwd is the worktree root.
# ROOT_WORKTREE_PATH is the main checkout, when the caller provides it.
set -euo pipefail

resolve_donor_root() {
  if [[ -n "${ROOT_WORKTREE_PATH:-}" ]]; then
    printf '%s\n' "$ROOT_WORKTREE_PATH"
    return
  fi
  local common
  common="$(git rev-parse --git-common-dir)"
  if [[ "$common" == .git ]]; then
    git rev-parse --show-toplevel
  else
    dirname "$common"
  fi
}

worktree_root="$(git rev-parse --show-toplevel)"
donor_root="$(resolve_donor_root)"

if [[ "$donor_root" != "$worktree_root" && ! -e .cursor/agent-tooling-local.yaml && -f "$donor_root/.cursor/agent-tooling-local.yaml" ]]; then
  mkdir -p .cursor
  cp "$donor_root/.cursor/agent-tooling-local.yaml" .cursor/agent-tooling-local.yaml
fi

# Slash commands live under gitignored .cursor/commands. Copy each entry
# unchanged (names, modes, and contents — including *.md.off).
ensure_cursor_commands() {
  if [[ "$donor_root" == "$worktree_root" ]]; then
    return 0
  fi
  local src="$donor_root/.cursor/commands"
  if [[ ! -d "$src" ]]; then
    return 0
  fi
  mkdir -p .cursor/commands
  local entry base
  while IFS= read -r -d '' entry; do
    base="${entry##*/}"
    if [[ -e ".cursor/commands/$base" || -L ".cursor/commands/$base" ]]; then
      continue
    fi
    cp -a "$entry" ".cursor/commands/$base"
  done < <(find "$src" -mindepth 1 -maxdepth 1 -print0)
}

ensure_cursor_commands

# Local Cursor rules are gitignored except the tracked module-splitting rule.
# Copy each missing donor entry so worktrees get the same always-on guidance.
ensure_cursor_rules() {
  if [[ "$donor_root" == "$worktree_root" ]]; then
    return 0
  fi
  local src="$donor_root/.cursor/rules"
  if [[ ! -d "$src" ]]; then
    return 0
  fi
  mkdir -p .cursor/rules
  local entry base
  while IFS= read -r -d '' entry; do
    base="${entry##*/}"
    if [[ -e ".cursor/rules/$base" || -L ".cursor/rules/$base" ]]; then
      continue
    fi
    cp -a "$entry" ".cursor/rules/$base"
  done < <(find "$src" -mindepth 1 -maxdepth 1 -print0)
}

ensure_cursor_rules

# /spawn-lan-server lives on the donor checkout. Copy the skill into this
# worktree so agents can spawn the LAN Vite here without reading the parent.
ensure_spawn_lan_server_skill() {
  if [[ "$donor_root" == "$worktree_root" ]]; then
    return 0
  fi
  local src="$donor_root/.cursor/skills/spawn-lan-server"
  local dest=".cursor/skills/spawn-lan-server"
  if [[ ! -d "$src" ]]; then
    return 0
  fi
  if [[ -d "$dest" ]]; then
    return 0
  fi
  mkdir -p "$dest/registrations"
  local name
  for name in SKILL.md port.py spawn.sh stop.sh seed; do
    if [[ -e "$src/$name" ]]; then
      cp -a "$src/$name" "$dest/$name"
    fi
  done
  if [[ -f "$dest/SKILL.md" ]]; then
    python3 - "$dest/SKILL.md" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
old = (
    "This directory lives on the main checkout only. `.cursor/**` is gitignored, "
    "so `git worktree add` does not copy it. A worktree path will not contain "
    "`spawn.sh`. Call the scripts by the directory of this `SKILL.md`."
)
new = (
    "`scripts/setup-worktree.sh` copies this directory into the worktree. "
    "Run the scripts from this checkout. Pass the worktree root to `spawn.sh`."
)
if old in text:
    path.write_text(text.replace(old, new, 1), encoding="utf-8")
PY
  fi
  echo "copied spawn-lan-server skill from $donor_root"
}

ensure_spawn_lan_server_skill

if [[ -n "${ROOT_WORKTREE_PATH:-}" && ! -e config.json && -f "${ROOT_WORKTREE_PATH}/config.json" ]]; then
  cp "${ROOT_WORKTREE_PATH}/config.json" config.json
fi

if [[ "$donor_root" != "$worktree_root" && ! -e .env && -f "$donor_root/.env" ]]; then
  cp "$donor_root/.env" .env
  echo "copied .env from $donor_root"
fi

if [[ -n "${ROOT_WORKTREE_PATH:-}" && ! -e .grok/config.toml && -f "${ROOT_WORKTREE_PATH}/.grok/config.toml" ]]; then
  mkdir -p .grok
  cp "${ROOT_WORKTREE_PATH}/.grok/config.toml" .grok/config.toml
fi

ensure_server_certs() {
  local cert_name="localhost+1.pem"
  local key_name="localhost+1-key.pem"
  local rel_cert_dir="apps/server/certs"
  local wt_cert_dir="$worktree_root/$rel_cert_dir"
  local donor_cert_dir="$donor_root/$rel_cert_dir"

  if [[ "$donor_root" == "$worktree_root" ]]; then
    return 0
  fi

  # Older setup replaced this directory with a symlink, which hid the tracked
  # README. Keep a real directory and copy the generated pems into it.
  if [[ -L "$wt_cert_dir" ]]; then
    rm -f "$wt_cert_dir"
  fi
  mkdir -p "$wt_cert_dir"
  if [[ ! -e "$wt_cert_dir/README.md" ]]; then
    git checkout -- "$rel_cert_dir/README.md"
  fi

  if [[ -f "$wt_cert_dir/$cert_name" && -f "$wt_cert_dir/$key_name" ]]; then
    return 0
  fi

  if [[ ! -f "$donor_cert_dir/$cert_name" || ! -f "$donor_cert_dir/$key_name" ]]; then
    return 0
  fi

  cp -a "$donor_cert_dir/$cert_name" "$donor_cert_dir/$key_name" "$wt_cert_dir/"
  echo "copied WebTransport certs from $donor_root"
}

ensure_server_certs

if [[ -f .worktree-port ]]; then
  echo "worktree dev port $(tr -d '[:space:]' < .worktree-port)"
else
  node --input-type=module <<'EOF'
import { createServer } from 'node:net'
import { writeFileSync } from 'node:fs'

function free(port) {
  return new Promise((resolve) => {
    const server = createServer()
    server.unref()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true))
    })
  })
}

const candidates = new Set()
while (candidates.size < 400) {
  candidates.add(20_000 + Math.floor(Math.random() * 30_000))
}

for (const port of candidates) {
  if (!(await free(port))) continue
  writeFileSync('.worktree-port', `${port}\n`)
  console.log(`worktree dev port ${port}`)
  process.exit(0)
}

console.error('no free port for this worktree')
process.exit(1)
EOF
fi

# Main checkout keeps 21100/31100. A worktree gets its own HTTP (TCP) and
# WebTransport (UDP) ports so local servers can run side by side.
ensure_worktree_game_ports() {
  if [[ "$donor_root" == "$worktree_root" ]]; then
    return 0
  fi
  node --input-type=module <<'EOF'
import { createSocket } from 'node:dgram'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'

const RESERVED = new Set([5174, 21100, 31100])

function readPort(path) {
  try {
    const port = Number(readFileSync(path, 'utf8').trim())
    if (Number.isInteger(port) && port >= 1 && port <= 65535) return port
  } catch {
    return undefined
  }
  return undefined
}

function freeTcp(port) {
  return new Promise((resolve) => {
    const server = createServer()
    server.unref()
    server.once('error', () => resolve(false))
    server.listen(port, '0.0.0.0', () => {
      server.close(() => resolve(true))
    })
  })
}

function freeUdp(port) {
  return new Promise((resolve) => {
    const socket = createSocket('udp4')
    socket.once('error', () => {
      try {
        socket.close()
      } catch {
        // already closed
      }
      resolve(false)
    })
    socket.bind(port, '0.0.0.0', () => {
      socket.close(() => resolve(true))
    })
  })
}

async function pick(kind, reserved) {
  const candidates = new Set()
  while (candidates.size < 400) {
    candidates.add(20_000 + Math.floor(Math.random() * 30_000))
  }
  for (const port of candidates) {
    if (reserved.has(port)) continue
    const free = kind === 'udp' ? await freeUdp(port) : await freeTcp(port)
    if (!free) continue
    return port
  }
  throw new Error(`no free ${kind} port for this worktree`)
}

const vitePort = readPort('.worktree-port')
const reserved = new Set(RESERVED)
if (vitePort !== undefined) reserved.add(vitePort)

let httpPort = readPort('.worktree-http-port')
if (httpPort === undefined) {
  httpPort = await pick('tcp', reserved)
  writeFileSync('.worktree-http-port', `${httpPort}\n`)
}
reserved.add(httpPort)

let wtPort = readPort('.worktree-webtransport-port')
if (wtPort === undefined) {
  wtPort = await pick('udp', reserved)
  writeFileSync('.worktree-webtransport-port', `${wtPort}\n`)
}

console.log(`worktree rust http port ${httpPort}`)
console.log(`worktree rust webtransport port ${wtPort}`)
EOF
}

ensure_worktree_game_ports

# Copied .env still points at the main checkout's 21100/31100. Rewrite the
# local client URLs so tools that only read .env hit this worktree's server.
sync_worktree_game_env() {
  if [[ "$donor_root" == "$worktree_root" ]]; then
    return 0
  fi
  if [[ ! -f .worktree-http-port || ! -f .worktree-webtransport-port ]]; then
    return 0
  fi
  if [[ ! -f .env ]]; then
    return 0
  fi
  python3 - <<'PY'
from pathlib import Path

http = Path(".worktree-http-port").read_text(encoding="utf-8").strip()
wt = Path(".worktree-webtransport-port").read_text(encoding="utf-8").strip()
path = Path(".env")
wanted = {
    "VITE_GAME_HTTP_URL": f"http://127.0.0.1:{http}",
    "VITE_GAME_WEBSOCKET_URL": f"ws://127.0.0.1:{http}",
    "VITE_GAME_WEBTRANSPORT_URL": f"https://127.0.0.1:{wt}",
    "VITE_DEV_REUSE_HOST_FOR_TRANSPORT": "1",
}
seen = set()
out = []
for line in path.read_text(encoding="utf-8").splitlines():
    key = line.split("=", 1)[0] if "=" in line and not line.startswith("#") else ""
    if key in wanted:
        out.append(f"{key}={wanted[key]}")
        seen.add(key)
    else:
        out.append(line)
for key, value in wanted.items():
    if key not in seen:
        out.append(f"{key}={value}")
text = "\n".join(out)
if text and not text.endswith("\n"):
    text += "\n"
path.write_text(text, encoding="utf-8")
PY
}

sync_worktree_game_env

ensure_node_modules() {
  if [[ -x node_modules/.bin/vite ]]; then
    return
  fi

  # Real (non-symlink) tree without vite — refresh in place.
  if [[ -e node_modules && ! -L node_modules ]]; then
    echo "installing npm dependencies (vite missing)"
    npm ci
    return
  fi

  if [[ -L node_modules ]]; then
    rm -f node_modules
  fi

  if [[ "${WORKTREE_NODE_MODULES:-}" == install ]]; then
    echo "installing npm dependencies (WORKTREE_NODE_MODULES=install)"
    npm ci
    return
  fi

  if [[ "$donor_root" != "$worktree_root" ]] &&
    [[ -x "$donor_root/node_modules/.bin/vite" ]] &&
    [[ -f "$donor_root/package-lock.json" ]] &&
    cmp -s package-lock.json "$donor_root/package-lock.json"; then
    echo "linking node_modules from $donor_root"
    ln -s "$donor_root/node_modules" node_modules
    return
  fi

  echo "installing npm dependencies (vite missing)"
  npm ci
}

ensure_node_modules

ensure_cargo_target() {
  # Workspace root Cargo.toml puts the lockfile and artifacts at the repo root.
  local target_rel="target"
  local lock_rel="Cargo.lock"
  local target="$worktree_root/$target_rel"

  if [[ -e "$target" ]]; then
    return
  fi

  if [[ "${WORKTREE_CARGO_TARGET:-}" == local ]]; then
    return
  fi

  if [[ "$donor_root" == "$worktree_root" ]]; then
    return
  fi

  local donor_target="$donor_root/$target_rel"
  if [[ ! -d "$donor_target/debug" ]]; then
    return
  fi

  if [[ ! -f "$donor_root/$lock_rel" || ! -f "$worktree_root/$lock_rel" ]]; then
    echo "skipping $target_rel link ($lock_rel missing in worktree or $donor_root; set WORKTREE_CARGO_TARGET=local to silence)"
    return
  fi

  if ! cmp -s "$worktree_root/$lock_rel" "$donor_root/$lock_rel"; then
    echo "skipping $target_rel link ($lock_rel differs from $donor_root; set WORKTREE_CARGO_TARGET=local to silence)"
    return
  fi

  echo "linking $target_rel from $donor_root"
  ln -s "$donor_target" "$target"
}

ensure_cargo_target
