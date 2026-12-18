mod adaptive_background;
mod build_info;
mod config;
mod game;
mod glitch_egress;
mod hub;
mod id;
mod image_palette;
mod jigsaw;
mod network_glitch;
mod otel;
mod proto;
mod tls;
mod transport;

use crate::config::Config;
use crate::game::GameStore;
use crate::game::sync_profile::SyncProfile;
use crate::hub::Hub;
use crate::network_glitch::NetworkGlitch;
use crate::tls::ensure_dev_certs;
use clap::Parser;
use tracing::info;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    rustls::crypto::aws_lc_rs::default_provider()
        .install_default()
        .expect("install rustls crypto provider");

    let provider = otel::init_tracing().map_err(|e| anyhow::anyhow!(e))?;

    let config = Config::parse();
    let network_glitch = NetworkGlitch::from_config(&config)?;
    let tls = ensure_dev_certs(
        &config.cert_dir,
        &config.public_host,
        config.cert_file.as_deref(),
        config.key_file.as_deref(),
    )?;
    let hub = Hub::new(&config);
    let sync_profile = SyncProfile::parse_env(&config.effective_world_sync_profile());
    let games = GameStore::new(
        config.presentation_delay_ms,
        sync_profile,
        !network_glitch.enabled(),
    );
    let palette = image_palette::ImagePalette::open(&config.server_data_path)
        .map_err(|err| anyhow::anyhow!(err))?;
    let adaptive = adaptive_background::AdaptiveBackground::open(
        config.server_data_path.join("adaptive"),
        config.adaptive_background_block_size,
    )
    .map_err(|err| anyhow::anyhow!(err))?;

    info!(
        server_id = %otel::server_id(),
        http = %config.http_addr,
        webtransport = %config.webtransport_addr,
        world_sync_profile = ?sync_profile,
        network_glitch = network_glitch.enabled(),
        relay_extra_pose_ticks = !network_glitch.enabled(),
        image_palette_cache = %config.server_data_path.display(),
        adaptive_background_block_size = config.adaptive_background_block_size,
        "starting jigsaw-gg-server"
    );

    let http_hub = hub.clone();
    let http_games = games.clone();
    let http_glitch = network_glitch.clone();
    let http_palette = palette;
    let http_adaptive = adaptive;
    let http_addr = config.http_addr;
    let http = tokio::spawn(async move {
        transport::websocket::serve(
            http_addr,
            http_hub,
            http_games,
            http_glitch,
            http_palette,
            http_adaptive,
        )
        .await
    });

    let wt_hub = hub.clone();
    let wt_games = games.clone();
    let wt_addr = config.webtransport_addr;
    let wt_host = config.public_host.clone();
    let wt_tls = tls.clone();
    let wt_glitch = network_glitch;
    let webtransport = tokio::spawn(async move {
        transport::webtransport::serve(wt_addr, wt_hub, wt_games, wt_tls, wt_host, wt_glitch).await
    });

    let result = tokio::select! {
        res = http => res.map_err(|e| anyhow::anyhow!(e)).and_then(|r| r),
        res = webtransport => res.map_err(|e| anyhow::anyhow!(e)).and_then(|r| r),
    };

    if let Some(provider) = provider
        && let Err(err) = provider.shutdown()
    {
        eprintln!("[jigsaw-gg-server] OTEL shutdown error: {err}");
    }

    result
}
