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

if [[ -n "${ROOT_WORKTREE_PATH:-}" && ! -e config.json && -f "${ROOT_WORKTREE_PATH}/config.json" ]]; then
  cp "${ROOT_WORKTREE_PATH}/config.json" config.json
fi

if [[ -n "${ROOT_WORKTREE_PATH:-}" && ! -e .env && -f "${ROOT_WORKTREE_PATH}/.env" ]]; then
  cp "${ROOT_WORKTREE_PATH}/.env" .env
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

  donor_has_certs() {
    [[ -f "$donor_cert_dir/$cert_name" && -f "$donor_cert_dir/$key_name" ]]
  }

  wt_has_local_certs() {
    [[ -e "$wt_cert_dir/$cert_name" && -e "$wt_cert_dir/$key_name" && ! -L "$wt_cert_dir" ]]
  }

  if [[ -L "$wt_cert_dir" ]]; then
    if [[ "$(readlink "$wt_cert_dir")" == "$donor_cert_dir" ]] && donor_has_certs; then
      return 0
    fi
    rm -f "$wt_cert_dir"
  fi

  if donor_has_certs; then
    :
  elif wt_has_local_certs; then
    mkdir -p "$donor_cert_dir"
    cp -a "$wt_cert_dir/$cert_name" "$wt_cert_dir/$key_name" "$donor_cert_dir/"
    echo "copied WebTransport certs from worktree to $donor_cert_dir"
  elif [[ ! -e "$wt_cert_dir" ]]; then
    return 0
  fi

  if [[ ! -f "$donor_cert_dir/$cert_name" || ! -f "$donor_cert_dir/$key_name" ]]; then
    return 0
  fi

  if [[ -d "$wt_cert_dir" ]]; then
    rm -rf "$wt_cert_dir"
  elif [[ -e "$wt_cert_dir" ]]; then
    rm -f "$wt_cert_dir"
  fi

  ln -s "$donor_cert_dir" "$wt_cert_dir"
  echo "linked $rel_cert_dir -> $donor_cert_dir"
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
  local target_rel="apps/server/target"
  local lock_rel="apps/server/Cargo.lock"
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

  if [[ ! -f "$donor_root/$lock_rel" || ! -f "$worktree_root/$lock_rel" ]] ||
    ! cmp -s "$worktree_root/$lock_rel" "$donor_root/$lock_rel"; then
    echo "skipping $target_rel link (Cargo.lock differs from $donor_root; set WORKTREE_CARGO_TARGET=local to silence)"
    return
  fi

  echo "linking $target_rel from $donor_root"
  mkdir -p "$(dirname "$target")"
  ln -s "$donor_target" "$target"
}

ensure_cargo_target
