#!/usr/bin/env bash

CALLER_PATH=$(pwd)
SCRIPT_FULL_PATH=$(realpath $0)
ROOT_DIRECTORY_FULL_PATH=$(dirname $SCRIPT_FULL_PATH)

THIS_SCRIPT=$SCRIPT_FULL_PATH
SERVER_MANIFEST="${ROOT_DIRECTORY_FULL_PATH}/apps/server/Cargo.toml"

# Docker-style KEY=VALUE loader (no shell evaluation; keeps ; & etc. literal).
load_dotenv() {
    local env_file=$1
    local line key value
    while IFS= read -r line || [[ -n "$line" ]]; do
        [[ -z "$line" || "$line" == \#* ]] && continue
        key=${line%%=*}
        value=${line#*=}
        export "$key=$value"
    done < "$env_file"
}


if [[ "$1" == "help-json" ]]; then
    cat <<'EOF'
{
  "available_commands": [
    {
      "name": "pre-commit",
      "summary": "stage the tree and run the pre-commit suite",
      "group": "dev"
    },
    {
      "name": "gen-proto",
      "summary": "regenerate TypeScript from proto/",
      "group": "proto"
    },
    {
      "name": "build",
      "summary": "production web build and server cargo build",
      "group": "web+server"
    },
    {
      "name": "test",
      "summary": "run the server test suite",
      "group": "server"
    },
    {
      "name": "build-compose",
      "summary": "build the game server Docker image",
      "group": "server"
    },
    {
      "name": "run-rust-server-local",
      "summary": "cargo run the local game server with certs and env",
      "group": "server"
    }
  ]
}
EOF
    exit 0

elif [[ "$1" == "pre-commit" ]]; then
    shift

    git add -A
    # git reset manage.sh
    git reset -- dev/
    uvx pre-commit run -a | cat

    LAST_PIPE_STATUS=${PIPESTATUS[0]}
    exit $LAST_PIPE_STATUS

elif [[ "$1" == "gen-proto" ]]; then
    shift
    bash "$ROOT_DIRECTORY_FULL_PATH/scripts/gen-proto.sh" "$@"
    exit $?

elif [[ "$1" == "build" ]]; then
    shift
    cd "$ROOT_DIRECTORY_FULL_PATH" || exit 1
    npm run build || exit $?
    cargo build --manifest-path "$SERVER_MANIFEST" --config 'build.warnings="deny"' "$@"
    exit $?

elif [[ "$1" == "test" ]]; then
    shift
    cd "$ROOT_DIRECTORY_FULL_PATH" || exit 1
    # Binary crate: --all-targets covers the bin, its unit tests, and any
    # integration tests. There is no library, so doctests are not a target.
    cargo test --manifest-path "$SERVER_MANIFEST" --all-targets --config 'build.warnings="deny"' "$@"
    exit $?

elif [[ "$1" == "build-compose" ]]; then
    shift
    docker compose build
    exit $?

elif [[ "$1" == "run-rust-server-local" ]]; then
    shift
    cd "$ROOT_DIRECTORY_FULL_PATH" || exit 1

    ROOT_ENV="$ROOT_DIRECTORY_FULL_PATH/.env"
    if [[ -f "$ROOT_ENV" ]]; then
        load_dotenv "$ROOT_ENV"
    fi

    # Worktree setup writes these so this checkout does not collide with the
    # main tree's 21100/31100. They win over .env after the dotenv load.
    if [[ -f "$ROOT_DIRECTORY_FULL_PATH/.worktree-http-port" ]]; then
        HTTP_ADDR="0.0.0.0:$(tr -d '[:space:]' < "$ROOT_DIRECTORY_FULL_PATH/.worktree-http-port")"
        export HTTP_ADDR
    fi
    if [[ -f "$ROOT_DIRECTORY_FULL_PATH/.worktree-webtransport-port" ]]; then
        WEBTRANSPORT_ADDR="0.0.0.0:$(tr -d '[:space:]' < "$ROOT_DIRECTORY_FULL_PATH/.worktree-webtransport-port")"
        export WEBTRANSPORT_ADDR
    fi

    CERT_DIR="$ROOT_DIRECTORY_FULL_PATH/apps/server/certs"
    CERT_FILE="$CERT_DIR/localhost+1.pem"
    KEY_FILE="$CERT_DIR/localhost+1-key.pem"
    if [[ ! -f "$CERT_FILE" || ! -f "$KEY_FILE" ]]; then
        echo "Missing WebTransport certs:" >&2
        echo "  $CERT_FILE" >&2
        echo "  $KEY_FILE" >&2
        echo "Generate with: mkcert -cert-file \"$CERT_FILE\" -key-file \"$KEY_FILE\" localhost 127.0.0.1" >&2
        exit 1
    fi
    export CERT_DIR CERT_FILE KEY_FILE

    if [[ -z "${BUILD_COMMIT:-}" ]]; then
        BUILD_COMMIT="$(git -C "$ROOT_DIRECTORY_FULL_PATH" rev-parse --short=6 HEAD 2>/dev/null || true)"
        export BUILD_COMMIT
    fi
    if [[ -z "${BUILD_COMMIT_LOG:-}" ]]; then
        BUILD_COMMIT_LOG="$(git -C "$ROOT_DIRECTORY_FULL_PATH" --no-pager log -1 --no-color 2>/dev/null || true)"
        export BUILD_COMMIT_LOG
    fi

    exec cargo run --manifest-path "$SERVER_MANIFEST" "$@"

else
    echo "Unknown command: $1"
    exit 1
fi
