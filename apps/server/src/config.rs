use clap::Parser;
use serde::Deserialize;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Parser)]
#[command(
    name = "jigsaw-gg-server",
    about = "WebTransport + WebSocket game sync server"
)]
pub struct Config {
    /// HTTP unary API + WebSocket listen address
    #[arg(long, env = "HTTP_ADDR", default_value = "0.0.0.0:21100")]
    pub http_addr: SocketAddr,

    /// WebTransport (HTTP/3 / QUIC) listen address
    #[arg(long, env = "WEBTRANSPORT_ADDR", default_value = "0.0.0.0:31100")]
    pub webtransport_addr: SocketAddr,

    /// Public hostname for TLS SANs / listen logs (not returned in JoinGame play paths)
    #[arg(long, env = "PUBLIC_HOST", default_value = "localhost")]
    pub public_host: String,

    /// Directory for TLS certificate / key (generated if missing)
    #[arg(long, env = "CERT_DIR", default_value = "certs")]
    pub cert_dir: PathBuf,

    /// TLS certificate PEM path (optional; overrides CERT_DIR lookup)
    #[arg(long, env = "CERT_FILE")]
    pub cert_file: Option<PathBuf>,

    /// TLS private key PEM path (optional; must be set together with CERT_FILE)
    #[arg(long, env = "KEY_FILE")]
    pub key_file: Option<PathBuf>,

    /// Default room used when a client does not specify one
    #[arg(long, env = "DEFAULT_ROOM", default_value = "default")]
    pub default_room: String,

    /// Max datagram / frame size in bytes
    #[arg(long, env = "MAX_PAYLOAD_BYTES", default_value_t = 65_535)]
    pub max_payload_bytes: usize,

    // ── Network glitch ──────────────────────────────────────────────────────
    /// Mean one-way delay (milliseconds) on lobby HTTP, WebSocket, and WebTransport.
    #[arg(long, env = "NETWORK_GLITCH_LATENCY_MS", default_value_t = 0)]
    pub network_glitch_latency_ms: u64,

    /// Latency jitter half-range in milliseconds (± around mean, floored at 0).
    /// Same transports as `NETWORK_GLITCH_LATENCY_MS`.
    #[arg(long, env = "NETWORK_GLITCH_LATENCY_JITTER_MS", default_value_t = 0)]
    pub network_glitch_latency_jitter_ms: u64,

    /// Percentage of WebTransport datagrams to drop (0–100).
    /// Reliable streams, WebSocket, and HTTP ignore this.
    #[arg(long, env = "NETWORK_GLITCH_DROP_PERCENT", default_value_t = 0.0)]
    pub network_glitch_drop_percent: f64,

    /// Percentage of WebSocket and WebTransport payloads to deliver twice (0–100).
    /// The copy is scheduled after another one-way delay. HTTP responses are not duplicated.
    #[arg(long, env = "NETWORK_GLITCH_DUP_PERCENT", default_value_t = 0.0)]
    pub network_glitch_dup_percent: f64,

    /// Remote cursor/held presentation lag reported in Welcome (milliseconds).
    #[arg(long, env = "PRESENTATION_DELAY_MS", default_value_t = 100)]
    pub presentation_delay_ms: u32,

    /// Downlink motion policy: `repaired` (default) or `relay` (raw last-sample relay).
    /// When `WORLD_SYNC_PROFILE` is unset, repo-root `config.json` `world_sync_profile` is used.
    #[arg(long, env = "WORLD_SYNC_PROFILE", default_value = "repaired")]
    pub world_sync_profile: String,

    /// Directory of cached image-analysis JSON. One file per image URL.
    #[arg(
        long,
        env = "JIGSAW_GG_SERVER_DATA_PATH",
        default_value = "tmp/image-palette"
    )]
    pub server_data_path: PathBuf,

    /// Pixel size of one adaptive-background sample. Larger is cheaper and coarser.
    #[arg(long, env = "ADAPTIVE_BACKGROUND_BLOCK_SIZE", default_value_t = 32)]
    pub adaptive_background_block_size: u32,
}

#[derive(Debug, Deserialize)]
struct RootConfigJson {
    world_sync_profile: Option<String>,
}

impl Config {
    /// `WORLD_SYNC_PROFILE` env, else `config.json` `world_sync_profile`, else CLI/default.
    pub fn effective_world_sync_profile(&self) -> String {
        if std::env::var_os("WORLD_SYNC_PROFILE").is_some() {
            return self.world_sync_profile.clone();
        }
        world_sync_profile_from_config_json().unwrap_or_else(|| self.world_sync_profile.clone())
    }
}

fn config_json_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    if let Ok(manifest) = manifest.canonicalize()
        && let Some(repo_root) = manifest.parent().and_then(|p| p.parent())
    {
        paths.push(repo_root.join("config.json"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        let cwd_config = cwd.join("config.json");
        if !paths.iter().any(|p| p == &cwd_config) {
            paths.push(cwd_config);
        }
    }
    paths
}

fn world_sync_profile_from_config_json() -> Option<String> {
    for path in config_json_paths() {
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<RootConfigJson>(&raw) else {
            continue;
        };
        let Some(value) = parsed.world_sync_profile else {
            continue;
        };
        let trimmed = value.trim();
        if trimmed.is_empty() {
            continue;
        }
        tracing::debug!(path = %path.display(), world_sync_profile = %trimmed, "config.json world sync profile");
        return Some(trimmed.to_string());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_world_sync_profile_from_json() {
        let parsed: RootConfigJson =
            serde_json::from_str(r#"{"world_sync_profile":"relay"}"#).unwrap();
        assert_eq!(parsed.world_sync_profile.as_deref(), Some("relay"));
    }
}
