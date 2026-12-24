use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use tracing::{debug, warn};

const MAX_PAYLOAD_BYTES: usize = 512 * 1024;
const MIN_INTERVAL: Duration = Duration::from_millis(250);

struct ProxyConfig {
    endpoint: String,
    headers: HashMap<String, String>,
    client: reqwest::Client,
}

static CONFIG: OnceLock<ProxyConfig> = OnceLock::new();
static LAST_FORWARD: OnceLock<DashMap<String, Instant>> = OnceLock::new();

fn last_forward() -> &'static DashMap<String, Instant> {
    LAST_FORWARD.get_or_init(DashMap::new)
}

/// Remember the server OTLP HTTP target so client batches can reuse it.
pub fn install(endpoint: String, headers: HashMap<String, String>) {
    let client = reqwest::Client::new();
    let _ = CONFIG.set(ProxyConfig {
        endpoint,
        headers,
        client,
    });
}

/// Forward a browser OTLP protobuf batch. Drops empty, oversized, or
/// rate-limited payloads. The room does not inspect span contents.
pub fn forward_client_otlp(player_id: &str, game_id: &str, bytes: Vec<u8>) {
    if bytes.is_empty() || bytes.len() > MAX_PAYLOAD_BYTES {
        debug!(
            %player_id,
            %game_id,
            bytes = bytes.len(),
            "drop client telemetry batch"
        );
        return;
    }
    let Some(config) = CONFIG.get() else {
        debug!(%player_id, %game_id, "drop client telemetry: OTLP endpoint unset");
        return;
    };
    let now = Instant::now();
    if let Some(prev) = last_forward().get(player_id)
        && now.duration_since(*prev) < MIN_INTERVAL
    {
        debug!(%player_id, %game_id, "drop client telemetry: rate limited");
        return;
    }
    last_forward().insert(player_id.to_string(), now);

    let Ok(handle) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let endpoint = config.endpoint.clone();
    let headers = config.headers.clone();
    let client = config.client.clone();
    let player_id = player_id.to_string();
    let game_id = game_id.to_string();
    handle.spawn(async move {
        let mut request = client
            .post(&endpoint)
            .header("content-type", "application/x-protobuf")
            .body(bytes);
        for (key, value) in headers {
            request = request.header(key, value);
        }
        match request.send().await {
            Ok(response) if response.status().is_success() => {}
            Ok(response) => {
                warn!(
                    %player_id,
                    %game_id,
                    status = %response.status(),
                    "client telemetry proxy rejected"
                );
            }
            Err(err) => {
                warn!(%player_id, %game_id, error = %err, "client telemetry proxy failed");
            }
        }
    });
}
