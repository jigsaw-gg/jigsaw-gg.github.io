"""OpenObserve connection settings and SQL column names."""

from __future__ import annotations

import base64
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STREAM = "default"

def otel_sql_col(otlp_attr: str) -> str:
    """Map OTLP attribute name to OpenObserve SQL column (dots → underscores)."""

    return otlp_attr.replace(".", "_")


# SQL column names (canonical snake_case OTLP keys; legacy dotted forms still map).
SESSION_ID_SQL = "jigsaw_session_id"
LEGACY_SESSION_ID_SQL = "game_id"
PLAYER_ID_SQL = "jigsaw_player_id"
LEGACY_PLAYER_ID_SQL = "player_id"
TAB_ID_SQL = "jigsaw_tab_id"
SESSION_ELAPSED_MS_SQL = "jigsaw_session_elapsed_ms"
TAB_HIDDEN_SQL = "jigsaw_tab_hidden"

PLAY_READY_OPS = frozenset(
    {
        "game_play_connect",
        "game_play_welcome",
        "game_world_ready",
        "game_join",
    }
)

# Client span operation_name → investigation role

SERVER_JOIN_OPS = (
    "client_envelope",
    "move_held",
    "claim",
    "release",
    "merge",
)

SESSION_ANCHOR_OPS = (
    "game_session_live",
    "game_world_ready",
    "game_play_connect",
)

OP_ROLE: dict[str, str] = {
    "cursor_local": "mover_local",
    "game_relay_cursor_uplink": "mover_uplink",
    "game_relay_held_uplink": "mover_held_uplink",
    "game_relay_wire_cursor": "observer_wire",
    "game_relay_tick_ingress": "observer_tick",
    "cursor_remote": "observer_paint",
    "game_relay_observer_lag": "observer_lag",
    "game_session_clock_regressed": "clock",
    "game_session_clock_catch_up": "clock",
    "game_tick_stale": "tick_reject",
    "game_wire_cursor_tick_rejected": "wire_reject",
    "game_relay_tick_envelope": "tick_envelope",
    "game_tick_drop_not_ready": "tick_reject",
    "game_world_stream_stale": "stream_stale",
    "game_resync_send": "resync",
    "game_tab_visibility": "tab_vis",
    "game_tab_focus": "tab_vis",
    "game_otel_export_pulse": "otel_pulse",
    "piece_remote": "observer_piece",
    "game_presentation_phase": "presentation_phase",
    "game_presentation_piece_pose_jump": "piece_jump",
    "game_presentation_release_tick": "release_tick",
}

LIGHT_FETCH_EXTRA_OPS = (
    "game_heartbeat_slow",
    "game_play_connect",
    "game_play_welcome",
    "game_join",
    "game_get",
    "game_relay_tick_envelope",
    "game_tab_visibility",
    "game_world_stream_stale",
    "game_resync_send",
    "game_tick_drop_not_ready",
    "game_pose_snapshot",
)

@dataclass(frozen=True)
class OoConfig:
    base_url: str  # e.g. http://127.0.0.1:15080/api/default
    username: str
    password: str
    stream: str = DEFAULT_STREAM

    @property
    def auth_header(self) -> str:
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode(
            "ascii"
        )
        return f"Basic {token}"


def sql_escape(value: str) -> str:
    return value.replace("'", "''")


def session_id_where(session_id: str) -> str:
    """Match client + server spans (canonical id, legacy server columns)."""
    sid = sql_escape(session_id)
    return (
        f"({SESSION_ID_SQL} = '{sid}' OR {LEGACY_SESSION_ID_SQL} = '{sid}')"
    )

def load_dotenv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.is_file():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        out[key.strip()] = val.strip().strip('"').strip("'")
    return out


def config_from_env(env_path: Path | None = None) -> OoConfig:
    env = load_dotenv(env_path or ROOT / ".env")
    endpoint = env.get("OTEL_EXPORTER_OTLP_HTTP_ENDPOINT", "").rstrip("/")
    if not endpoint:
        raise SystemExit("Missing OTEL_EXPORTER_OTLP_HTTP_ENDPOINT in .env")
    user = env.get("OTEL_OTEL_EXPORTER_OTLP_USERNAME", "")
    password = env.get("OTEL_OTEL_EXPORTER_OTLP_PASSWORD", "")
    if not user:
        raise SystemExit("Missing OTEL_OTEL_EXPORTER_OTLP_USERNAME in .env")
    return OoConfig(base_url=endpoint, username=user, password=password)
